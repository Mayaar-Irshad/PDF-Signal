import type { BoundedList, EntropyStatistics, NameCount, PdfDateEntry } from '../types/analysis';
import { ALPHANUMERIC, BYTE, isAsciiDigit, latin1FromBytes, latin1ToBytes } from './byteUtils';
import { decodeHexEscapeAt, formatNameForDisplay } from './decodePdfNames';
import { EntropyAccumulator } from './entropy';
import { readDateAt } from './pdfDates';
import { COLORS_THRESHOLD, PDFID_KEYWORDS } from './pdfidKeywords';

/**
 * Bytes of the current word that are retained. PDFiD keeps whole words in memory; PDF Signal
 * keeps a bounded prefix, which is enough to match every keyword (at most 12 characters) and
 * prevents a hostile file from forcing unbounded string growth. The full word length is still
 * tracked, so over-long words can never be mistaken for keywords.
 */
export const WORD_CAPACITY = 256;

/** Byte values Python's `str.isdigit()` accepts besides 0–9: ², ³ and ¹ (Latin-1). */
const PYTHON_ONLY_DIGITS = new Set([0xb2, 0xb3, 0xb9]);

const COLORS_NAME = latin1ToBytes('Colors');

/** Learns where things are while the scan runs. It cannot influence the counts. */
export interface ScanObserver {
  /** Stream data in `[from, to)`, in file order. */
  readonly onStreamData: (from: number, to: number) => void;
  /** A PDFiD name keyword such as `/JS`, with the offset of its slash. */
  readonly onNameKeyword: (name: string, offset: number) => void;
}

export interface KeywordScanOptions {
  /** First byte to tokenize; earlier bytes (the PDF header) only contribute to entropy. */
  readonly startOffset: number;
  /** Collect every other PDF name, like `pdfid.py --all`. */
  readonly collectNames: boolean;
  readonly maxDistinctNames: number;
  readonly maxDates: number;
  readonly observer?: ScanObserver;
  /** Receives the number of bytes processed so far. */
  readonly onProgress?: (processedBytes: number) => void;
  readonly progressIntervalBytes?: number;
}

export interface KeywordScanOutput {
  /** Occurrences per keyword, aligned with `PDFID_KEYWORDS`. */
  readonly counts: readonly number[];
  /** Hex-escaped occurrences per keyword, aligned with `PDFID_KEYWORDS`. */
  readonly hexcodeCounts: readonly number[];
  /** PDFiD's `/Colors > 2^24` counter. */
  readonly colorsOverThreshold: number;
  readonly entropy: EntropyStatistics;
  readonly dates: BoundedList<PdfDateEntry>;
  readonly names: BoundedList<NameCount>;
  readonly namesWithHexEscapes: number;
  readonly malformedHexEscapes: number;
  /** True when the data ended between a `stream` keyword and its `endstream`. */
  readonly endedInsideStream: boolean;
  /** True when PDFiD 0.2.10 would raise ValueError on a `/Colors` value (see below). */
  readonly pdfidColorsValueError: boolean;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Bytes the scanner stops at. `/` starts every name and `:` is part of every date. Each bare
 * keyword contains one of the letters: `j` obj and endobj, `x` xref and startxref, `m` stream
 * and endstream, `l` trailer. All other bytes only matter for the entropy statistics.
 */
const LANDMARK = new Uint8Array(256);
for (const byte of latin1ToBytes('/:jxml')) {
  LANDMARK[byte] = 1;
}
/** The same for two bytes at a time. Symmetric, so byte order does not matter. */
const LANDMARK_PAIR = new Uint8Array(1 << 16);
for (let pair = 0; pair < LANDMARK_PAIR.length; pair++) {
  LANDMARK_PAIR[pair] = (LANDMARK[pair & 0xff] ?? 0) | (LANDMARK[pair >> 8] ?? 0);
}

/** A bare keyword, found through the landmark letter at `anchor`. */
interface BareKeyword {
  readonly index: number;
  readonly bytes: Uint8Array;
  readonly anchor: number;
}

function bareKeywords(letter: string, ...names: string[]): readonly BareKeyword[] {
  return names.map((name) => ({
    index: PDFID_KEYWORDS.findIndex((keyword) => keyword.name === name),
    bytes: latin1ToBytes(name),
    anchor: name.indexOf(letter),
  }));
}

const OBJ_KEYWORDS = bareKeywords('j', 'obj', 'endobj');
const XREF_KEYWORDS = bareKeywords('x', 'xref', 'startxref');
const STREAM_KEYWORDS = bareKeywords('m', 'stream', 'endstream');
const TRAILER_KEYWORDS = bareKeywords('l', 'trailer');
const NO_KEYWORDS: readonly BareKeyword[] = [];

/** Keywords that can have the landmark at `position`, judging by one neighbouring byte. */
function candidatesAt(bytes: Uint8Array, position: number): readonly BareKeyword[] {
  switch (bytes[position]) {
    case 0x6a: // j, after b
      return bytes[position - 1] === 0x62 ? OBJ_KEYWORDS : NO_KEYWORDS;
    case 0x78: // x, before r
      return bytes[position + 1] === 0x72 ? XREF_KEYWORDS : NO_KEYWORDS;
    case 0x6d: // m, after a
      return bytes[position - 1] === 0x61 ? STREAM_KEYWORDS : NO_KEYWORDS;
    case 0x6c: // l, after i
      return bytes[position - 1] === 0x69 ? TRAILER_KEYWORDS : NO_KEYWORDS;
    default:
      return NO_KEYWORDS;
  }
}
const STREAM_INDEX = PDFID_KEYWORDS.findIndex((keyword) => keyword.name === 'stream');
const ENDSTREAM_INDEX = PDFID_KEYWORDS.findIndex((keyword) => keyword.name === 'endstream');

/** Name keywords without their slash; their position here is their id in `NameTable`. */
const NAME_KEYWORDS = PDFID_KEYWORDS.flatMap((keyword, index) =>
  keyword.name.startsWith('/')
    ? [{ index, name: keyword.name, bytes: latin1ToBytes(keyword.name.slice(1)) }]
    : [],
);

/**
 * Counts names without creating a string per occurrence: an open-addressing hash table over the
 * decoded name bytes. The hash is keyed per table, so a file cannot be crafted to collide.
 */
class NameTable {
  private readonly multiplier = Math.floor(Math.random() * 0x3fffffff) * 2 + 1;
  private readonly seed = Math.floor(Math.random() * 0xffffffff) | 0;
  private readonly mask: number;
  /** Id + 1 of the name in each slot; 0 when free. */
  private readonly slots: Int32Array;
  private readonly offsets: number[] = [];
  private readonly lengths: number[] = [];
  private readonly hashes: number[] = [];
  private pool = new Uint8Array(1024);
  private poolLength = 0;
  readonly counts: number[] = [];
  readonly hexcodeCounts: number[] = [];

  constructor(capacity: number) {
    let size = 64;
    while (size < capacity * 2) {
      size *= 2;
    }
    this.mask = size - 1;
    this.slots = new Int32Array(size);
  }

  get size(): number {
    return this.counts.length;
  }

  hash(bytes: Uint8Array, start: number, end: number): number {
    let hash = this.seed;
    for (let index = start; index < end; index++) {
      hash = Math.imul(hash ^ (bytes[index] ?? 0), this.multiplier);
      hash ^= hash >>> 15;
    }
    return hash;
  }

  /** The id of a name, or -1 when it is not in the table. */
  find(bytes: Uint8Array, start: number, length: number, hash: number): number {
    for (let slot = hash & this.mask; ; slot = (slot + 1) & this.mask) {
      const id = (this.slots[slot] ?? 0) - 1;
      if (id < 0) {
        return -1;
      }
      if (this.hashes[id] === hash && this.lengths[id] === length) {
        const offset = this.offsets[id] ?? 0;
        let index = 0;
        while (index < length && this.pool[offset + index] === bytes[start + index]) {
          index++;
        }
        if (index === length) {
          return id;
        }
      }
    }
  }

  /** Adds a name that is not in the table yet. The caller respects the capacity. */
  add(bytes: Uint8Array, start: number, length: number, hash: number): number {
    if (this.poolLength + length > this.pool.length) {
      const grown = new Uint8Array(Math.max(this.pool.length * 2, this.poolLength + length));
      grown.set(this.pool);
      this.pool = grown;
    }
    this.pool.set(bytes.subarray(start, start + length), this.poolLength);
    const id = this.size;
    this.offsets.push(this.poolLength);
    this.lengths.push(length);
    this.hashes.push(hash);
    this.counts.push(0);
    this.hexcodeCounts.push(0);
    this.poolLength += length;
    let slot = hash & this.mask;
    while (this.slots[slot] !== 0) {
      slot = (slot + 1) & this.mask;
    }
    this.slots[slot] = id + 1;
    return id;
  }

  nameOf(id: number): string {
    const offset = this.offsets[id] ?? 0;
    return latin1FromBytes(this.pool, offset, offset + (this.lengths[id] ?? 0));
  }
}

/**
 * The main loop of pdfid.py `PDFiD()` (version 0.2.10), restructured to skip bytes that cannot
 * matter.
 *
 * Tokenization rules, matching upstream exactly:
 *   - Only `[A-Za-z0-9]` bytes form words; every other byte ends the current word. A word is
 *     a *name* when the delimiter before it was `/`.
 *   - Inside a name, `#` followed by two hexadecimal digits is decoded and appended, and the
 *     occurrence is counted in the keyword's hexcode count. A `#` without two hex digits ends
 *     the word but leaves the name state on, so `/A#ZZB` yields the names `/A` and `/ZZB`.
 *   - Name keywords match only complete words, case-sensitively. Because `.`, `_` and `-` end a
 *     word, `/JS_x` counts as `/JS` (PDF syntax would treat it as one name).
 *   - Keywords are counted everywhere, including inside stream data; `stream` and `endstream`
 *     only toggle the stream state that the entropy statistics use.
 *
 * Upstream runs every byte through a tokenizer, a date parser and two histograms. The result
 * depends on far fewer bytes: names begin at `/`, dates contain `D:` and every bare keyword has
 * a letter that is rare elsewhere. So this scanner jumps from one such landmark to the next,
 * examines its surroundings, and leaves the histograms to bulk counting between stream
 * boundaries. `tests/unit/scannerEquivalence.test.ts` checks it against the byte-by-byte rules.
 */
class PdfidScanner {
  readonly counts = new Array<number>(PDFID_KEYWORDS.length).fill(0);
  readonly hexcodeCounts = new Array<number>(PDFID_KEYWORDS.length).fill(0);
  readonly entropy = new EntropyAccumulator();
  colorsOverThreshold = 0;
  namesWithHexEscapes = 0;
  malformedHexEscapes = 0;
  pdfidColorsValueError = false;
  insideStream = false;

  private readonly bytes: Uint8Array;
  private readonly options: KeywordScanOptions;
  private readonly start: number;
  /** Start of the range not yet added to the entropy statistics. */
  private rangeStart = 0;
  /** Bytes before this offset were consumed by a hex escape, which hides them from dates. */
  private escapedUntil = 0;
  /** Offset of the last completed name (after its `/`), or -1. */
  private lastNameStart = -1;
  private lastNameIsColors = false;

  /** Decoded bytes of a name that contains escapes. */
  private readonly word = new Uint8Array(WORD_CAPACITY);
  private readonly table: NameTable;
  private namesOmitted = 0;
  private readonly dateEntries: PdfDateEntry[] = [];
  private datesOmitted = 0;

  constructor(bytes: Uint8Array, options: KeywordScanOptions) {
    // 16-bit reads need an even offset into the underlying buffer.
    this.bytes = bytes.byteOffset % 2 === 0 ? bytes : bytes.slice();
    this.options = options;
    this.start = Math.min(Math.max(0, options.startOffset), bytes.length);
    this.table = new NameTable(
      NAME_KEYWORDS.length + (options.collectNames ? options.maxDistinctNames : 0),
    );
    for (const { bytes: name } of NAME_KEYWORDS) {
      this.table.add(name, 0, name.length, this.table.hash(name, 0, name.length));
    }
  }

  run(): void {
    const { length } = this.bytes;
    const interval = this.options.progressIntervalBytes ?? 1 << 20;
    let position = this.start;
    for (let next = this.start + interval; position < length; next += interval) {
      if (position < next) {
        position = this.scanTo(position, Math.min(length, next));
      }
      if (position >= next) {
        this.options.onProgress?.(position);
      }
    }
    this.closeRange(length);
    NAME_KEYWORDS.forEach(({ index }, id) => {
      this.counts[index] = this.table.counts[id] ?? 0;
      this.hexcodeCounts[index] = this.table.hexcodeCounts[id] ?? 0;
    });
  }

  dates(): BoundedList<PdfDateEntry> {
    const entries = [...this.dateEntries].sort((left, right) =>
      compareCodeUnits(left.value, right.value),
    );
    return { entries, omitted: this.datesOmitted };
  }

  names(): BoundedList<NameCount> {
    const entries = this.table.counts
      .map((count, id) => ({ id, count }))
      .slice(NAME_KEYWORDS.length)
      .map(({ id, count }) => ({ name: '/' + this.table.nameOf(id), id, count }))
      .sort((left, right) => compareCodeUnits(left.name, right.name))
      .map(({ name, id, count }) => ({
        name: formatNameForDisplay(name),
        count,
        hexcodeCount: this.table.hexcodeCounts[id] ?? 0,
      }));
    return { entries, omitted: this.namesOmitted };
  }

  /** Processes the landmarks in `[from, to)`. A name that crosses `to` is read to its end. */
  private scanTo(from: number, to: number): number {
    const { bytes } = this;
    const pairs = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
    let position = from;
    while (position < to) {
      if (position % 2 === 0) {
        const lastPair = to >> 1;
        let pair = position >> 1;
        while (pair < lastPair && LANDMARK_PAIR[pairs[pair] ?? 0] === 0) {
          pair++;
        }
        position = pair * 2;
        if (position >= to) {
          break;
        }
      }
      const byte = bytes[position] ?? 0;
      if (LANDMARK[byte] === 0) {
        position++;
      } else if (byte === BYTE.SLASH) {
        position = this.readNames(position + 1);
      } else {
        if (byte === BYTE.COLON) {
          this.checkDate(position);
        } else {
          this.checkBareKeyword(position);
        }
        position++;
      }
    }
    return position;
  }

  private checkBareKeyword(position: number): void {
    const { bytes } = this;
    for (const keyword of candidatesAt(bytes, position)) {
      const start = position - keyword.anchor;
      const end = start + keyword.bytes.length;
      if (start < this.start || end > bytes.length) {
        continue;
      }
      let matched = 0;
      while (matched < keyword.bytes.length && bytes[start + matched] === keyword.bytes[matched]) {
        matched++;
      }
      if (
        matched === keyword.bytes.length &&
        (start === this.start || ALPHANUMERIC[bytes[start - 1] ?? 0] === 0) &&
        (end === bytes.length || ALPHANUMERIC[bytes[end] ?? 0] === 0)
      ) {
        this.counts[keyword.index] = (this.counts[keyword.index] ?? 0) + 1;
        if (keyword.index === STREAM_INDEX && !this.insideStream) {
          this.switchStreamState(end);
        } else if (keyword.index === ENDSTREAM_INDEX && this.insideStream) {
          // PDFiD counts the endstream keyword as stream data first, then takes it back out.
          this.switchStreamState(start);
        }
        return;
      }
    }
  }

  private switchStreamState(boundary: number): void {
    this.closeRange(boundary);
    this.insideStream = !this.insideStream;
  }

  private closeRange(end: number): void {
    this.entropy.addRange(this.bytes, this.rangeStart, end, this.insideStream);
    if (this.insideStream) {
      this.options.observer?.onStreamData(this.rangeStart, end);
    }
    this.rangeStart = end;
  }

  /**
   * Reads the name that starts at `position`, just after a `/`, and any further names split off
   * by malformed `#` escapes. Returns the offset of the delimiter that ended the last one.
   */
  private readNames(position: number): number {
    const { bytes, word } = this;
    const { length: end } = bytes;
    let wordStart = position;
    let index = position;
    /** Decoded length; only maintained once the name contains an escape. */
    let decodedLength = -1;
    for (;;) {
      const runStart = index;
      while (index < end && ALPHANUMERIC[bytes[index] ?? 0] === 1) {
        index++;
      }
      if (decodedLength >= 0) {
        for (let at = runStart; at < index; at++, decodedLength++) {
          if (decodedLength < WORD_CAPACITY) {
            word[decodedLength] = bytes[at] ?? 0;
          }
        }
      }
      const isEscape = index < end && bytes[index] === BYTE.HASH;
      const decoded = isEscape ? decodeHexEscapeAt(bytes, index) : -1;
      if (decoded >= 0) {
        if (decodedLength < 0) {
          decodedLength = index - wordStart;
          word.set(bytes.subarray(wordStart, wordStart + Math.min(decodedLength, WORD_CAPACITY)));
        }
        if (decodedLength < WORD_CAPACITY) {
          word[decodedLength] = decoded;
        }
        decodedLength++;
        index += 3;
        this.escapedUntil = index;
        continue;
      }

      const escaped = decodedLength >= 0;
      const source = escaped ? word : bytes;
      const sourceStart = escaped ? 0 : wordStart;
      const wordLength = escaped ? decodedLength : index - wordStart;
      // Upstream checks a /Colors value only when a delimiter ends it: not at a malformed
      // escape, and not at the end of the data.
      if (this.lastNameIsColors && index < end && !isEscape) {
        this.checkColorsValue(wordStart, index);
      }
      if (wordLength > 0) {
        const id = this.recordName(source, sourceStart, wordLength, escaped);
        const keyword = id < 0 ? undefined : NAME_KEYWORDS[id];
        if (keyword !== undefined) {
          this.options.observer?.onNameKeyword(keyword.name, wordStart - 1);
        }
        this.lastNameStart = wordStart;
      }
      if (!isEscape) {
        if (this.lastNameIsColors) {
          this.checkColorsValuesAfter(index);
        }
        return index;
      }
      this.malformedHexEscapes++;
      index++;
      wordStart = index;
      decodedLength = -1;
    }
  }

  /** Counts a name and returns its id, or -1 when it is not listed. */
  private recordName(
    source: Uint8Array,
    start: number,
    length: number,
    hasHexEscape: boolean,
  ): number {
    if (hasHexEscape) {
      this.namesWithHexEscapes++;
    }
    this.lastNameIsColors =
      length === COLORS_NAME.length &&
      COLORS_NAME.every((byte, index) => source[start + index] === byte);
    if (length > WORD_CAPACITY) {
      if (this.options.collectNames) {
        this.namesOmitted++;
      }
      return -1;
    }
    const { table } = this;
    const hash = table.hash(source, start, start + length);
    let id = table.find(source, start, length, hash);
    if (id < 0) {
      if (!this.options.collectNames) {
        return -1;
      }
      if (table.size - NAME_KEYWORDS.length >= this.options.maxDistinctNames) {
        this.namesOmitted++;
        return -1;
      }
      id = table.add(source, start, length, hash);
    }
    table.counts[id] = (table.counts[id] ?? 0) + 1;
    if (hasHexEscape) {
      table.hexcodeCounts[id] = (table.hexcodeCounts[id] ?? 0) + 1;
    }
    return id;
  }

  /**
   * pdfid.py `cCVE_2009_3459.Check` for the word written in `[start, end)`, which a delimiter
   * ended. Reads the file rather than the retained prefix, because every character counts.
   */
  private checkColorsValue(start: number, end: number): void {
    if (start === end) {
      return;
    }
    let value = 0;
    let hasPythonOnlyDigit = false;
    for (let index = start; index < end; index++) {
      let byte = this.bytes[index] ?? 0;
      if (byte === BYTE.HASH) {
        byte = decodeHexEscapeAt(this.bytes, index);
        index += 2;
      }
      if (PYTHON_ONLY_DIGITS.has(byte)) {
        hasPythonOnlyDigit = true;
      } else if (!isAsciiDigit(byte)) {
        return;
      } else if (value <= COLORS_THRESHOLD) {
        // Saturating: once the value exceeds the threshold its exact size no longer matters.
        value = value * 10 + (byte - BYTE.DIGIT_0);
      }
    }
    if (hasPythonOnlyDigit) {
      // Python's isdigit() accepts ², ³ and ¹ but int() rejects them, so PDFiD stops with
      // ValueError. PDF Signal does not count the value and records the difference.
      this.pdfidColorsValueError = true;
    } else if (value > COLORS_THRESHOLD) {
      this.colorsOverThreshold++;
    }
  }

  /** Checks every bare word between a /Colors name and the next name. */
  private checkColorsValuesAfter(position: number): void {
    const { bytes } = this;
    let wordStart = position;
    for (let index = position; index < bytes.length; index++) {
      const byte = bytes[index] ?? 0;
      if (ALPHANUMERIC[byte] === 0) {
        this.checkColorsValue(wordStart, index);
        wordStart = index + 1;
        if (byte === BYTE.SLASH) {
          return;
        }
      }
    }
  }

  private checkDate(colon: number): void {
    const marker = colon - 1;
    if (marker < this.start || marker < this.escapedUntil || this.bytes[marker] !== BYTE.UPPER_D) {
      return;
    }
    const value = readDateAt(this.bytes, colon);
    if (value === null) {
      return;
    }
    if (this.dateEntries.length < this.options.maxDates) {
      this.dateEntries.push({ value, name: formatNameForDisplay(this.lastName()) });
    } else {
      this.datesOmitted++;
    }
  }

  /** The last completed name with its slash, decoded again from its position in the file. */
  private lastName(): string {
    if (this.lastNameStart < 0) {
      return '';
    }
    let name = '/';
    let index = this.lastNameStart;
    while (name.length <= WORD_CAPACITY && index < this.bytes.length) {
      let code = this.bytes[index] ?? 0;
      if (ALPHANUMERIC[code] === 1) {
        index++;
      } else {
        code = decodeHexEscapeAt(this.bytes, index);
        if (code < 0) {
          break;
        }
        index += 3;
      }
      name += String.fromCharCode(code);
    }
    return name;
  }
}

/**
 * Runs the PDFiD keyword scan over `bytes`, starting at `options.startOffset`.
 * Framework-independent and synchronous; call it from a Web Worker for large inputs.
 */
export function scanKeywords(bytes: Uint8Array, options: KeywordScanOptions): KeywordScanOutput {
  const scanner = new PdfidScanner(bytes, options);
  scanner.run();
  return {
    counts: scanner.counts,
    hexcodeCounts: scanner.hexcodeCounts,
    colorsOverThreshold: scanner.colorsOverThreshold,
    entropy: scanner.entropy.calculate(),
    dates: scanner.dates(),
    names: scanner.names(),
    namesWithHexEscapes: scanner.namesWithHexEscapes,
    malformedHexEscapes: scanner.malformedHexEscapes,
    endedInsideStream: scanner.insideStream,
    pdfidColorsValueError: scanner.pdfidColorsValueError,
  };
}
