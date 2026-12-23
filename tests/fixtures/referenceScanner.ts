import { EofStateMachine } from '../../src/features/pdf-analysis/engine/analyzeEof';
import {
  BYTE,
  hexDigitValue,
  latin1FromBytes,
} from '../../src/features/pdf-analysis/engine/byteUtils';
import {
  decodeHexEscapeAt,
  formatNameForDisplay,
} from '../../src/features/pdf-analysis/engine/decodePdfNames';
import { PdfDateParser } from '../../src/features/pdf-analysis/engine/pdfDates';
import {
  COLORS_THRESHOLD,
  PDFID_KEYWORDS,
} from '../../src/features/pdf-analysis/engine/pdfidKeywords';
import {
  WORD_CAPACITY,
  type KeywordScanOptions,
  type KeywordScanOutput,
} from '../../src/features/pdf-analysis/engine/scanKeywords';
import type {
  BoundedList,
  EntropyStatistics,
  NameCount,
  PdfDateEntry,
} from '../../src/features/pdf-analysis/types/analysis';

/**
 * A direct, byte-by-byte port of the main loop of pdfid.py `PDFiD()`: every byte goes through
 * the tokenizer, the date parser and the histograms, exactly as upstream does it. It is slow and
 * easy to compare with the Python source. The engine skips most bytes instead, and
 * `scannerEquivalence.test.ts` requires both to agree.
 */

const PYTHON_ONLY_DIGITS = new Set([0xb2, 0xb3, 0xb9]);
const COLORS_NAME = 'Colors';
const MAX_KEYWORD_WORD_LENGTH = 12;

function isAlphanumericByte(byte: number): boolean {
  return hexDigitValue(byte) >= 0 || /[A-Za-z]/.test(String.fromCharCode(byte));
}

const ENDSTREAM_BYTES = Array.from('endstream', (character) => character.charCodeAt(0));

/** Shannon entropy in bits per byte, summed bucket by bucket in the same order as PDFiD. */
function shannonEntropy(buckets: Float64Array, total: number): number {
  let entropy = 0;
  for (const count of buckets) {
    const probability = count / total;
    if (probability > 0) {
      // pdfid.py: -x * math.log(x, 2), where math.log(x, 2) is computed as log(x) / log(2).
      entropy += -probability * (Math.log(probability) / Math.LN2);
    }
  }
  return entropy;
}

function sum(buckets: Float64Array): number {
  let total = 0;
  for (const count of buckets) {
    total += count;
  }
  return total;
}

/**
 * Port of pdfid.py `cEntropy`: byte histograms for the whole file and for bytes PDFiD
 * classifies as stream data (between a `stream` keyword and the next `endstream`).
 */
class ByteEntropy {
  private readonly all = new Float64Array(256);
  private readonly stream = new Float64Array(256);

  add(byte: number, insideStream: boolean): void {
    this.all[byte] = (this.all[byte] ?? 0) + 1;
    if (insideStream) {
      this.stream[byte] = (this.stream[byte] ?? 0) + 1;
    }
  }

  /** The `endstream` keyword itself was counted as stream data; PDFiD takes it back out. */
  removeEndstreamKeyword(): void {
    for (const byte of ENDSTREAM_BYTES) {
      const count = this.stream[byte] ?? 0;
      if (count > 0) {
        this.stream[byte] = count - 1;
      }
    }
  }

  /**
   * Computes the statistics. PDFiD raises ZeroDivisionError when there are no bytes at all;
   * PDF Signal reports null entropy instead.
   */
  calculate(): EntropyStatistics {
    const nonStream = new Float64Array(256);
    for (let byte = 0; byte < 256; byte++) {
      nonStream[byte] = (this.all[byte] ?? 0) - (this.stream[byte] ?? 0);
    }
    const totalBytes = sum(this.all);
    const streamBytes = sum(this.stream);
    const nonStreamBytes = sum(nonStream);
    return {
      totalBytes,
      totalEntropy: totalBytes > 0 ? shannonEntropy(this.all, totalBytes) : null,
      streamBytes,
      streamEntropy: streamBytes > 0 ? shannonEntropy(this.stream, streamBytes) : null,
      nonStreamBytes,
      nonStreamEntropy: nonStreamBytes > 0 ? shannonEntropy(nonStream, nonStreamBytes) : null,
    };
  }
}

const plainKeywordIndex = new Map<string, number>();
const nameKeywordIndex = new Map<string, number>();
PDFID_KEYWORDS.forEach((keyword, index) => {
  if (keyword.name.startsWith('/')) {
    nameKeywordIndex.set(keyword.name.slice(1), index);
  } else {
    plainKeywordIndex.set(keyword.name, index);
  }
});

interface NameTally {
  count: number;
  hexcodeCount: number;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

class PdfidTokenizer {
  readonly counts = new Array<number>(PDFID_KEYWORDS.length).fill(0);
  readonly hexcodeCounts = new Array<number>(PDFID_KEYWORDS.length).fill(0);
  readonly entropy = new ByteEntropy();
  colorsOverThreshold = 0;
  namesWithHexEscapes = 0;
  malformedHexEscapes = 0;
  pdfidColorsValueError = false;
  insideStream = false;

  private readonly word = new Uint8Array(WORD_CAPACITY);
  private wordLength = 0;
  private wordHasHexEscape = false;
  private wordAllDigits = true;
  private wordHasPythonOnlyDigit = false;
  private wordNumericValue = 0;
  private inName = false;
  private lastName = '';
  private lastNameIsColors = false;

  private readonly dateParser = new PdfDateParser();
  private readonly dateEntries: PdfDateEntry[] = [];
  private datesOmitted = 0;
  private readonly nameTallies = new Map<string, NameTally>();
  private namesOmitted = 0;

  private readonly options: KeywordScanOptions;

  constructor(options: KeywordScanOptions) {
    this.options = options;
  }

  run(bytes: Uint8Array): void {
    const start = Math.min(Math.max(0, this.options.startOffset), bytes.length);
    for (let index = 0; index < start; index++) {
      this.entropy.add(bytes[index] ?? 0, false);
    }

    const interval = this.options.progressIntervalBytes ?? 1 << 20;
    let nextProgress = start + interval;
    let index = start;
    while (index < bytes.length) {
      const byte = bytes[index] ?? 0;
      let consumed = 1;
      if (isAlphanumericByte(byte)) {
        this.append(byte);
      } else if (this.inName && byte === BYTE.HASH) {
        const decoded = decodeHexEscapeAt(bytes, index);
        if (decoded >= 0) {
          this.append(decoded);
          this.wordHasHexEscape = true;
          // Upstream adds the two digits to the entropy histogram but never shows them to the
          // date parser; only the '#' itself reaches it below.
          this.entropy.add(bytes[index + 1] ?? 0, this.insideStream);
          this.entropy.add(bytes[index + 2] ?? 0, this.insideStream);
          consumed = 3;
        } else {
          this.malformedHexEscapes++;
          this.flushWord();
        }
      } else {
        this.checkColorsValue();
        this.flushWord();
        this.inName = byte === BYTE.SLASH;
      }

      const date = this.dateParser.feed(byte);
      if (date !== null) {
        this.recordDate(date);
      }
      this.entropy.add(byte, this.insideStream);

      index += consumed;
      if (index >= nextProgress) {
        this.options.onProgress?.(index);
        nextProgress += interval;
      }
    }
    // Upstream flushes the final word without the /Colors check.
    this.flushWord();
  }

  dates(): BoundedList<PdfDateEntry> {
    const entries = [...this.dateEntries].sort((left, right) =>
      compareCodeUnits(left.value, right.value),
    );
    return { entries, omitted: this.datesOmitted };
  }

  names(): BoundedList<NameCount> {
    const entries = [...this.nameTallies.entries()]
      .sort(([left], [right]) => compareCodeUnits(left, right))
      .map(([name, tally]) => ({
        name: formatNameForDisplay(name),
        count: tally.count,
        hexcodeCount: tally.hexcodeCount,
      }));
    return { entries, omitted: this.namesOmitted };
  }

  private append(code: number): void {
    if (this.wordLength < WORD_CAPACITY) {
      this.word[this.wordLength] = code;
    }
    this.wordLength++;
    if (code >= BYTE.DIGIT_0 && code <= BYTE.DIGIT_9) {
      // Saturating: once the value exceeds the threshold its exact size no longer matters.
      if (this.wordNumericValue <= COLORS_THRESHOLD) {
        this.wordNumericValue = this.wordNumericValue * 10 + (code - BYTE.DIGIT_0);
      }
    } else if (PYTHON_ONLY_DIGITS.has(code)) {
      this.wordHasPythonOnlyDigit = true;
    } else {
      this.wordAllDigits = false;
    }
  }

  /** pdfid.py `cCVE_2009_3459.Check`, called before a word is ended by a delimiter. */
  private checkColorsValue(): void {
    if (!this.lastNameIsColors || this.wordLength === 0 || !this.wordAllDigits) {
      return;
    }
    if (this.wordHasPythonOnlyDigit) {
      // Python's isdigit() accepts ², ³ and ¹ but int() rejects them, so PDFiD stops with
      // ValueError. PDF Signal does not count the value and records the difference.
      this.pdfidColorsValueError = true;
    } else if (this.wordNumericValue > COLORS_THRESHOLD) {
      this.colorsOverThreshold++;
    }
  }

  /** pdfid.py `UpdateWords`. */
  private flushWord(): void {
    if (this.wordLength === 0) {
      return;
    }
    const retained = Math.min(this.wordLength, WORD_CAPACITY);
    const text = latin1FromBytes(this.word, 0, retained);

    if (this.wordLength <= MAX_KEYWORD_WORD_LENGTH) {
      const keywordIndex = this.inName ? nameKeywordIndex.get(text) : plainKeywordIndex.get(text);
      if (keywordIndex !== undefined) {
        this.counts[keywordIndex] = (this.counts[keywordIndex] ?? 0) + 1;
        if (this.wordHasHexEscape) {
          this.hexcodeCounts[keywordIndex] = (this.hexcodeCounts[keywordIndex] ?? 0) + 1;
        }
      } else if (this.inName) {
        this.tallyName(text);
      }
    } else if (this.inName) {
      this.tallyName(text);
    }

    if (this.inName) {
      this.lastName = '/' + text;
      this.lastNameIsColors = this.wordLength === COLORS_NAME.length && text === COLORS_NAME;
      if (this.wordHasHexEscape) {
        this.namesWithHexEscapes++;
      }
    } else if (text === 'stream' && this.wordLength === 6) {
      this.insideStream = true;
    } else if (text === 'endstream' && this.wordLength === 9) {
      if (this.insideStream) {
        this.entropy.removeEndstreamKeyword();
      }
      this.insideStream = false;
    }

    this.wordLength = 0;
    this.wordHasHexEscape = false;
    this.wordAllDigits = true;
    this.wordHasPythonOnlyDigit = false;
    this.wordNumericValue = 0;
  }

  private tallyName(text: string): void {
    if (!this.options.collectNames) {
      return;
    }
    const key = '/' + text;
    const existing = this.nameTallies.get(key);
    if (this.wordLength > WORD_CAPACITY) {
      this.namesOmitted++;
    } else if (existing !== undefined) {
      existing.count++;
      if (this.wordHasHexEscape) {
        existing.hexcodeCount++;
      }
    } else if (this.nameTallies.size < this.options.maxDistinctNames) {
      this.nameTallies.set(key, { count: 1, hexcodeCount: this.wordHasHexEscape ? 1 : 0 });
    } else {
      this.namesOmitted++;
    }
  }

  private recordDate(value: string): void {
    if (this.dateEntries.length < this.options.maxDates) {
      this.dateEntries.push({ value, name: formatNameForDisplay(this.lastName) });
    } else {
      this.datesOmitted++;
    }
  }
}

export function referenceScanKeywords(
  bytes: Uint8Array,
  options: KeywordScanOptions,
): KeywordScanOutput {
  const tokenizer = new PdfidTokenizer(options);
  tokenizer.run(bytes);
  return {
    counts: tokenizer.counts,
    hexcodeCounts: tokenizer.hexcodeCounts,
    colorsOverThreshold: tokenizer.colorsOverThreshold,
    entropy: tokenizer.entropy.calculate(),
    dates: tokenizer.dates(),
    names: tokenizer.names(),
    namesWithHexEscapes: tokenizer.namesWithHexEscapes,
    malformedHexEscapes: tokenizer.malformedHexEscapes,
    endedInsideStream: tokenizer.insideStream,
    pdfidColorsValueError: tokenizer.pdfidColorsValueError,
  };
}

/** pdfid.py feeds every byte to its EOF parser. */
export function referenceEof(bytes: Uint8Array, startOffset: number) {
  const machine = new EofStateMachine();
  for (const byte of bytes.subarray(startOffset)) {
    machine.feed(byte);
  }
  machine.finish();
  return { eofCount: machine.eofCount, bytesAfterLastEof: machine.bytesAfterLastEof };
}
