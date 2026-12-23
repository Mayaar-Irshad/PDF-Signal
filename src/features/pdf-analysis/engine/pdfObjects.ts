import {
  BYTE,
  hexDigitValue,
  indexOfBytes,
  isAsciiDigit,
  isPdfWhitespace,
  latin1FromBytes,
  latin1ToBytes,
} from './byteUtils';

/**
 * A small, defensive PDF object parser used by the deep analysis.
 *
 * Unlike the PDFiD-compatible keyword scan, this follows PDF syntax (ISO 32000): names run
 * until whitespace or a delimiter and their `#xx` escapes are decoded, strings are decoded with
 * their escapes, and `N G R` references are recognized. Every loop is bounded by the input
 * length and by explicit limits, and malformed input produces partial results, never an
 * exception.
 */

export type PdfValue =
  | { readonly type: 'null' }
  | { readonly type: 'boolean'; readonly value: boolean }
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'name'; readonly value: string }
  | { readonly type: 'string'; readonly value: Uint8Array }
  | { readonly type: 'array'; readonly items: readonly PdfValue[] }
  | { readonly type: 'dict'; readonly entries: ReadonlyMap<string, PdfValue> }
  | { readonly type: 'ref'; readonly number: number; readonly generation: number }
  | { readonly type: 'keyword'; readonly value: string };

export type PdfDict = Extract<PdfValue, { type: 'dict' }>;

export interface ParseLimits {
  readonly maxDepth: number;
  readonly maxItems: number;
  readonly maxStringBytes: number;
  readonly maxTokens: number;
  /** Called when a limit or malformed data made the parser leave something out. */
  readonly onLoss?: () => void;
}

export const DEFAULT_PARSE_LIMITS: ParseLimits = {
  maxDepth: 32,
  // Not lower than the token limit, so items are never dropped without the object being reported
  // as oversized; and strings hold a whole decoded stream.
  maxItems: 500_000,
  maxStringBytes: 16 * 1024 * 1024,
  maxTokens: 500_000,
};

const MAX_NAME_LENGTH = 256;
const MAX_NUMBER_LENGTH = 32;
/** Integers with at most this many digits are represented exactly. */
const MAX_EXACT_DIGITS = 15;

const DELIMITERS = new Uint8Array(256);
for (const character of '()<>[]{}/%') {
  DELIMITERS[character.charCodeAt(0)] = 1;
}

/** 1 for regular characters: everything except whitespace and delimiters. */
const REGULAR = new Uint8Array(256);
/** 1 for PDF whitespace. */
const WHITESPACE = new Uint8Array(256);
for (let byte = 0; byte < 256; byte++) {
  WHITESPACE[byte] = isPdfWhitespace(byte) ? 1 : 0;
  REGULAR[byte] = WHITESPACE[byte] === 0 && DELIMITERS[byte] !== 1 ? 1 : 0;
}

function isRegular(byte: number): boolean {
  return REGULAR[byte] === 1;
}

const TEXT_CACHE_SIZE = 1024;
const MAX_CACHED_TEXT = 24;
const cachedTexts = new Array<string>(TEXT_CACHE_SIZE).fill('');

/**
 * Converts a short run of bytes to a string, reusing the last string that fell into the same
 * cache slot. PDF files repeat a small vocabulary of names and keywords, so this avoids most
 * allocations. A hit is always compared in full, so a collision only costs a conversion.
 */
function textOf(bytes: Uint8Array, start: number, end: number): string {
  const length = end - start;
  if (length === 0 || length > MAX_CACHED_TEXT) {
    return latin1FromBytes(bytes, start, end);
  }
  let hash = length;
  for (let index = start; index < end; index++) {
    hash = (Math.imul(hash, 31) + (bytes[index] ?? 0)) | 0;
  }
  const slot = (hash ^ (hash >>> 10)) & (TEXT_CACHE_SIZE - 1);
  const cached = cachedTexts[slot] ?? '';
  if (cached.length === length) {
    let index = 0;
    while (index < length && cached.charCodeAt(index) === bytes[start + index]) {
      index++;
    }
    if (index === length) {
      return cached;
    }
  }
  const text = latin1FromBytes(bytes, start, end);
  cachedTexts[slot] = text;
  return text;
}

type TokenBody =
  | { readonly kind: 'name'; readonly value: string }
  | { readonly kind: 'number'; readonly value: number; readonly integer: boolean }
  | { readonly kind: 'string'; readonly value: Uint8Array }
  | { readonly kind: 'dict-start' | 'dict-end' | 'array-start' | 'array-end' | 'eof' }
  | { readonly kind: 'keyword'; readonly value: string };

export type Token = TokenBody & { readonly start: number; readonly end: number };

/** `\n`, `\r`, `\t`, `\b` and `\f` in literal strings. */
const SIMPLE_ESCAPES: ReadonlyMap<number, number> = new Map([
  [0x6e, 10],
  [0x72, 13],
  [0x74, 9],
  [0x62, 8],
  [0x66, 12],
]);

/** Growable byte buffer with a hard cap; bytes beyond the cap are dropped. */
class ByteBuilder {
  private buffer = new Uint8Array(64);
  private length = 0;
  private readonly cap: number;

  constructor(cap: number) {
    this.cap = cap;
  }

  push(byte: number): void {
    if (this.length >= this.cap) {
      return;
    }
    if (this.length === this.buffer.length) {
      const grown = new Uint8Array(Math.min(this.cap, this.buffer.length * 2));
      grown.set(this.buffer);
      this.buffer = grown;
    }
    this.buffer[this.length++] = byte;
  }

  bytes(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

/** Results of `PdfLexer.readReferenceTail` that are not a generation number. */
const NOT_A_REFERENCE = -1;
const UNDECIDED = -2;

export class PdfLexer {
  position: number;
  tokensRead = 0;
  private readonly bytes: Uint8Array;
  private readonly end: number;
  private readonly limits: ParseLimits;
  private readonly pending: Token[] = [];

  constructor(
    bytes: Uint8Array,
    start = 0,
    end: number = bytes.length,
    limits: ParseLimits = DEFAULT_PARSE_LIMITS,
  ) {
    this.bytes = bytes;
    this.position = Math.max(0, start);
    this.end = Math.min(end, bytes.length);
    this.limits = limits;
  }

  next(): Token {
    return this.pending.pop() ?? this.read();
  }

  peek(): Token {
    const token = this.next();
    this.pending.push(token);
    return token;
  }

  pushBack(token: Token): void {
    this.pending.push(token);
  }

  /**
   * Quick look at what follows an integer: consumes `<generation> R` and returns the generation,
   * or returns `NOT_A_REFERENCE` when the next token is certainly not a number, or `UNDECIDED`
   * for anything unusual, which the caller resolves token by token.
   */
  readReferenceTail(first: Extract<Token, { kind: 'number' }>): number {
    const { bytes, end } = this;
    if (this.pending.length > 0 || !first.integer || first.value < 0) {
      return UNDECIDED;
    }
    let index = first.end;
    while (index < end && WHITESPACE[bytes[index] ?? 0] === 1) {
      index++;
    }
    if (index >= end) {
      return UNDECIDED;
    }
    const byte = bytes[index] ?? 0;
    if (byte === BYTE.SLASH || byte === 0x5b || byte === 0x5d || byte === 0x3e || byte === 0x3c) {
      return NOT_A_REFERENCE;
    }
    const digits = index;
    let generation = 0;
    while (index < end && isAsciiDigit(bytes[index] ?? 0)) {
      generation = generation * 10 + ((bytes[index] ?? 0) - BYTE.DIGIT_0);
      index++;
    }
    const afterDigits = index;
    while (index < end && WHITESPACE[bytes[index] ?? 0] === 1) {
      index++;
    }
    if (
      afterDigits === digits ||
      afterDigits - digits > MAX_EXACT_DIGITS ||
      index === afterDigits ||
      bytes[index] !== 0x52 ||
      index >= end ||
      (index + 1 < end && isRegular(bytes[index + 1] ?? 0)) ||
      this.tokensRead + 2 > this.limits.maxTokens
    ) {
      return UNDECIDED;
    }
    this.tokensRead += 2;
    this.position = index + 1;
    return generation;
  }

  private byteAt(index: number): number {
    return index < this.end ? (this.bytes[index] ?? -1) : -1;
  }

  private skipWhitespaceAndComments(): void {
    const { bytes, end } = this;
    let position = this.position;
    while (position < end) {
      const byte = bytes[position] ?? 0;
      if (WHITESPACE[byte] === 1) {
        position++;
      } else if (byte === BYTE.PERCENT) {
        while (position < end && bytes[position] !== BYTE.LF && bytes[position] !== BYTE.CR) {
          position++;
        }
      } else {
        break;
      }
    }
    this.position = position;
  }

  private read(): Token {
    this.skipWhitespaceAndComments();
    const start = this.position;
    if (start >= this.end || this.tokensRead >= this.limits.maxTokens) {
      return { kind: 'eof', start, end: start };
    }
    this.tokensRead++;
    return this.readBody(this.byteAt(start), start);
  }

  private readBody(byte: number, start: number): Token {
    switch (byte) {
      case BYTE.SLASH: {
        const value = this.readName();
        return { kind: 'name', value, start, end: this.position };
      }
      case 0x28: {
        // (
        const value = this.readLiteralString();
        return { kind: 'string', value, start, end: this.position };
      }
      case 0x3c: {
        // <
        if (this.byteAt(this.position + 1) === 0x3c) {
          this.position += 2;
          return { kind: 'dict-start', start, end: this.position };
        }
        const value = this.readHexString();
        return { kind: 'string', value, start, end: this.position };
      }
      case 0x3e: // >
        if (this.byteAt(this.position + 1) === 0x3e) {
          this.position += 2;
          return { kind: 'dict-end', start, end: this.position };
        }
        this.position++;
        return { kind: 'keyword', value: '>', start, end: this.position };
      case 0x5b: // [
        this.position++;
        return { kind: 'array-start', start, end: this.position };
      case 0x5d: // ]
        this.position++;
        return { kind: 'array-end', start, end: this.position };
      default:
        if (DELIMITERS[byte] === 1) {
          this.position++;
          return {
            kind: 'keyword',
            value: String.fromCharCode(byte),
            start,
            end: this.position,
          };
        }
        return this.readNumberOrKeyword(start);
    }
  }

  private readName(): string {
    const { bytes, end } = this;
    const start = this.position + 1; // after '/'
    let index = start;
    while (index < end && REGULAR[bytes[index] ?? 0] === 1 && bytes[index] !== BYTE.HASH) {
      index++;
    }
    this.position = index;
    const plain = textOf(bytes, start, Math.min(index, start + MAX_NAME_LENGTH));
    return index < end && bytes[index] === BYTE.HASH ? this.readEscapedName(plain) : plain;
  }

  /** Continues a name at its first `#`. */
  private readEscapedName(prefix: string): string {
    let name = prefix;
    while (this.position < this.end && isRegular(this.byteAt(this.position))) {
      let code = this.byteAt(this.position);
      if (code === BYTE.HASH) {
        const high = hexDigitValue(this.byteAt(this.position + 1));
        const low = hexDigitValue(this.byteAt(this.position + 2));
        if (high >= 0 && low >= 0) {
          code = high * 16 + low;
          this.position += 2;
        }
      }
      if (name.length < MAX_NAME_LENGTH) {
        name += String.fromCharCode(code);
      }
      this.position++;
    }
    return name;
  }

  private readNumberOrKeyword(start: number): Token {
    const { bytes, end } = this;
    let index = start;
    let digits = 0;
    let value = 0;
    while (index < end) {
      const byte = bytes[index] ?? 0;
      if (REGULAR[byte] === 0) {
        break;
      }
      if (byte >= BYTE.DIGIT_0 && byte <= BYTE.DIGIT_9) {
        value = value * 10 + (byte - BYTE.DIGIT_0);
        digits++;
      }
      index++;
    }
    this.position = index === start ? start + 1 : index;
    const length = this.position - start;
    // Most numbers are short unsigned integers, whose value is exact here.
    if (digits === length && length <= MAX_EXACT_DIGITS) {
      return { kind: 'number', value, integer: true, start, end: this.position };
    }
    const text = textOf(bytes, start, Math.min(this.position, start + MAX_NUMBER_LENGTH));
    if (digits > 0 && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) {
      return {
        kind: 'number',
        value: Number(text),
        integer: !text.includes('.'),
        start,
        end: this.position,
      };
    }
    return { kind: 'keyword', value: text, start, end: this.position };
  }

  private readLiteralString(): Uint8Array {
    const output = new ByteBuilder(this.limits.maxStringBytes);
    this.position++; // '('
    let depth = 1;
    while (this.position < this.end) {
      const byte = this.byteAt(this.position++);
      if (byte === BYTE.BACKSLASH) {
        this.readEscape(output);
      } else if (byte === 0x28) {
        depth++;
        output.push(byte);
      } else if (byte === 0x29) {
        depth--;
        if (depth === 0) {
          break;
        }
        output.push(byte);
      } else {
        output.push(byte);
      }
    }
    return output.bytes();
  }

  private readEscape(output: ByteBuilder): void {
    const byte = this.byteAt(this.position);
    if (byte < 0) {
      return;
    }
    this.position++;
    const mapped = SIMPLE_ESCAPES.get(byte);
    if (mapped !== undefined) {
      output.push(mapped);
    } else if (byte >= 0x30 && byte <= 0x37) {
      let value = byte - 0x30;
      for (let digits = 1; digits < 3; digits++) {
        const next = this.byteAt(this.position);
        if (next < 0x30 || next > 0x37) {
          break;
        }
        value = value * 8 + (next - 0x30);
        this.position++;
      }
      output.push(value & 0xff);
    } else if (byte === BYTE.CR) {
      if (this.byteAt(this.position) === BYTE.LF) {
        this.position++;
      }
    } else if (byte !== BYTE.LF) {
      output.push(byte);
    }
  }

  private readHexString(): Uint8Array {
    const output = new ByteBuilder(this.limits.maxStringBytes);
    this.position++; // '<'
    let high = -1;
    while (this.position < this.end) {
      const byte = this.byteAt(this.position++);
      if (byte === 0x3e) {
        break;
      }
      const value = hexDigitValue(byte);
      if (value < 0) {
        continue;
      }
      if (high < 0) {
        high = value;
      } else {
        output.push(high * 16 + value);
        high = -1;
      }
    }
    if (high >= 0) {
      output.push(high * 16);
    }
    return output.bytes();
  }
}

const NULL_VALUE: PdfValue = { type: 'null' };

const OBJECT_END_KEYWORDS = new Set(['stream', 'endstream', 'obj', 'endobj']);

function isStopToken(token: Token): boolean {
  return token.kind === 'eof' || (token.kind === 'keyword' && OBJECT_END_KEYWORDS.has(token.value));
}

function skipContainer(lexer: PdfLexer): void {
  let depth = 1;
  while (depth > 0) {
    const token = lexer.next();
    if (isStopToken(token)) {
      lexer.pushBack(token);
      return;
    }
    if (token.kind === 'dict-start' || token.kind === 'array-start') {
      depth++;
    } else if (token.kind === 'dict-end' || token.kind === 'array-end') {
      depth--;
    }
  }
}

/** Parses one PDF value. Returns null at the end of the input or at an object boundary. */
export function parseValue(
  lexer: PdfLexer,
  limits: ParseLimits = DEFAULT_PARSE_LIMITS,
): PdfValue | null {
  return parseToken(lexer, lexer.next(), limits, 0);
}

/** Parses the value that starts with `token`. */
function parseToken(
  lexer: PdfLexer,
  token: Token,
  limits: ParseLimits,
  depth: number,
): PdfValue | null {
  switch (token.kind) {
    case 'eof':
      return null;
    case 'name':
      return { type: 'name', value: token.value };
    case 'string':
      return { type: 'string', value: token.value };
    case 'number':
      return parseNumberOrReference(lexer, token, depth);
    case 'dict-start':
      if (depth >= limits.maxDepth) {
        limits.onLoss?.();
        skipContainer(lexer);
        return NULL_VALUE;
      }
      return parseDictionary(lexer, limits, depth + 1);
    case 'array-start':
      if (depth >= limits.maxDepth) {
        limits.onLoss?.();
        skipContainer(lexer);
        return NULL_VALUE;
      }
      return parseArray(lexer, limits, depth + 1);
    case 'dict-end':
    case 'array-end':
      return { type: 'keyword', value: token.kind === 'dict-end' ? '>>' : ']' };
    case 'keyword':
      if (OBJECT_END_KEYWORDS.has(token.value)) {
        lexer.pushBack(token);
        return null;
      }
      if (token.value === 'true' || token.value === 'false') {
        return { type: 'boolean', value: token.value === 'true' };
      }
      return token.value === 'null' ? NULL_VALUE : { type: 'keyword', value: token.value };
  }
}

function parseNumberOrReference(
  lexer: PdfLexer,
  first: Extract<Token, { kind: 'number' }>,
  depth: number,
): PdfValue {
  // Inside a container the following tokens are always read later, so looking ahead at bytes
  // instead of tokens leaves the token and byte accounting unchanged.
  if (depth > 0) {
    const generation = lexer.readReferenceTail(first);
    if (generation >= 0) {
      return { type: 'ref', number: first.value, generation };
    }
    if (generation === NOT_A_REFERENCE) {
      return { type: 'number', value: first.value };
    }
  }
  if (first.integer && first.value >= 0) {
    const second = lexer.next();
    if (second.kind === 'number' && second.integer && second.value >= 0) {
      const third = lexer.next();
      if (third.kind === 'keyword' && third.value === 'R') {
        return { type: 'ref', number: first.value, generation: second.value };
      }
      lexer.pushBack(third);
    }
    // Lenient readers such as pdf.js also accept "4 0R" without the space.
    if (second.kind === 'keyword' && /^\d{1,10}R$/.test(second.value)) {
      return { type: 'ref', number: first.value, generation: Number(second.value.slice(0, -1)) };
    }
    lexer.pushBack(second);
  }
  return { type: 'number', value: first.value };
}

function parseDictionary(lexer: PdfLexer, limits: ParseLimits, depth: number): PdfDict {
  const entries = new Map<string, PdfValue>();
  for (;;) {
    const token = lexer.next();
    if (token.kind === 'dict-end') {
      break;
    }
    if (isStopToken(token)) {
      lexer.pushBack(token);
      break;
    }
    if (token.kind !== 'name') {
      continue;
    }
    const first = lexer.next();
    if (first.kind === 'dict-end' || isStopToken(first)) {
      lexer.pushBack(first);
      continue;
    }
    const value = parseToken(lexer, first, limits, depth);
    if (value === null) {
      break;
    }
    if (entries.size < limits.maxItems || entries.has(token.value)) {
      entries.set(token.value, value);
    }
  }
  return { type: 'dict', entries };
}

function parseArray(lexer: PdfLexer, limits: ParseLimits, depth: number): PdfValue {
  const items: PdfValue[] = [];
  for (;;) {
    const token = lexer.next();
    if (token.kind === 'array-end' || token.kind === 'dict-end') {
      break;
    }
    if (isStopToken(token)) {
      lexer.pushBack(token);
      break;
    }
    const value = parseToken(lexer, token, limits, depth);
    if (value === null) {
      break;
    }
    if (items.length < limits.maxItems) {
      items.push(value);
    }
  }
  return { type: 'array', items };
}

/** Convenience accessors. */
export function dictGet(value: PdfValue | undefined, key: string): PdfValue | undefined {
  return value?.type === 'dict' ? value.entries.get(key) : undefined;
}

export function nameOf(value: PdfValue | undefined): string | null {
  return value?.type === 'name' ? value.value : null;
}

export function integerOf(value: PdfValue | undefined): number | null {
  return value?.type === 'number' && Number.isSafeInteger(value.value) ? value.value : null;
}

export interface PdfStream {
  readonly buffer: Uint8Array;
  readonly dataStart: number;
  readonly dataEnd: number;
}

export interface PdfObject {
  readonly number: number;
  readonly generation: number;
  readonly value: PdfValue;
  readonly stream: PdfStream | null;
  readonly source: 'file' | 'object-stream';
}

const ENDSTREAM = latin1ToBytes('endstream');
const TRAILER = latin1ToBytes('trailer');
const MAX_OBJECT_NUMBER = 2 ** 31 - 1;
const MAX_TRAILERS = 1_000;
/** Whitespace tolerated between the end of the stream data and `endstream`. */
const MAX_STREAM_PADDING = 1_024;
/** Bytes parsed between two checks of the time limit. */
const STOP_CHECK_BYTES = 1024 * 1024;

interface ObjectHeader {
  /** Offset of the first digit of the object number. */
  readonly start: number;
  readonly number: number;
  readonly generation: number;
  readonly bodyStart: number;
}

/** Reads a run of digits ending at `end`. Leading zeros are allowed, as PDF readers do. */
function readDigitsBackwards(
  bytes: Uint8Array,
  end: number,
): { value: number; start: number } | null {
  let start = end;
  while (start > 0 && isAsciiDigit(bytes[start - 1] ?? 0)) {
    start--;
  }
  if (start === end) {
    return null;
  }
  let significant = start;
  while (significant < end - 1 && bytes[significant] === BYTE.DIGIT_0) {
    significant++;
  }
  const value =
    end - significant > 10
      ? Number.POSITIVE_INFINITY
      : Number(latin1FromBytes(bytes, significant, end));
  return { value, start };
}

/** Skips whitespace and complete comments (`% … end of line`) that end at `end`. */
function skipSeparatorsBackwards(bytes: Uint8Array, end: number): number {
  let index = end;
  for (;;) {
    let crossedLineEnd = false;
    while (index > 0 && isPdfWhitespace(bytes[index - 1] ?? 0)) {
      index--;
      crossedLineEnd ||= bytes[index] === BYTE.LF || bytes[index] === BYTE.CR;
    }
    if (!crossedLineEnd) {
      return index;
    }
    let comment = -1;
    for (let at = index - 1; at >= 0; at--) {
      const byte = bytes[at];
      if (byte === BYTE.LF || byte === BYTE.CR) {
        break;
      }
      if (byte === BYTE.PERCENT) {
        comment = at;
      }
    }
    if (comment < 0) {
      return index;
    }
    index = comment;
  }
}

/** Offset of the next `obj` in `[from, to)`, or -1. Looks at about every third byte. */
function findObjKeyword(bytes: Uint8Array, from: number, to: number): number {
  let last = from + 2;
  while (last < to) {
    const byte = bytes[last];
    if (byte === 0x6a) {
      if (bytes[last - 1] === 0x62 && bytes[last - 2] === 0x6f) {
        return last - 2;
      }
      last += 3;
    } else {
      last += byte === 0x62 ? 1 : byte === 0x6f ? 2 : 3;
    }
  }
  return -1;
}

/**
 * Finds the next `<number> <generation> obj` header whose `obj` keyword lies in `[from, to)`.
 * As lenient as PDF readers: comments may separate the parts, numbers may have leading zeros
 * and the space before `obj` may be missing.
 */
export function findNextObjectHeader(
  bytes: Uint8Array,
  from: number,
  to = bytes.length,
): ObjectHeader | null {
  const limit = Math.min(to, bytes.length);
  let next = Math.max(1, from);
  for (;;) {
    const index = findObjKeyword(bytes, next, limit);
    if (index < 0) {
      return null;
    }
    next = index + 1;
    const after = bytes[index + 3];
    if (after !== undefined && isRegular(after)) {
      continue;
    }
    const generation = readDigitsBackwards(bytes, skipSeparatorsBackwards(bytes, index));
    if (generation === null) {
      continue;
    }
    const beforeGeneration = skipSeparatorsBackwards(bytes, generation.start);
    if (beforeGeneration === generation.start) {
      continue;
    }
    // Readers reach objects through cross-reference offsets, so a regular character right
    // before the number (as in "X4 0 obj") does not stop them.
    const number = readDigitsBackwards(bytes, beforeGeneration);
    if (number === null || number.value > MAX_OBJECT_NUMBER) {
      continue;
    }
    return {
      start: number.start,
      number: number.value,
      generation: generation.value,
      bodyStart: index + 3,
    };
  }
}

/** Finds `endstream`, remembering the last answer so repeated searches stay linear. */
class EndstreamFinder {
  private from = -1;
  private found = -1;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  find(start: number): number {
    const known = this.from >= 0 && start >= this.from && (this.found < 0 || start <= this.found);
    if (!known) {
      this.from = start;
      this.found = indexOfBytes(this.bytes, ENDSTREAM, start);
    }
    return this.found;
  }
}

/** Offset just after the `endstream` that follows `end` (whitespace allowed), or -1. */
export function endstreamAfter(bytes: Uint8Array, end: number): number {
  let after = end;
  const limit = Math.min(bytes.length, end + MAX_STREAM_PADDING);
  while (after < limit && isPdfWhitespace(bytes[after] ?? 0)) {
    after++;
  }
  return indexOfBytes(bytes, ENDSTREAM, after, after + ENDSTREAM.length) === after
    ? after + ENDSTREAM.length
    : -1;
}

/** Locates stream data after the `stream` keyword that ends at `keywordEnd`. */
function locateStreamData(
  bytes: Uint8Array,
  keywordEnd: number,
  dict: PdfValue,
  finder: EndstreamFinder,
): { dataStart: number; dataEnd: number; next: number } {
  let dataStart = keywordEnd;
  if (bytes[dataStart] === BYTE.CR && bytes[dataStart + 1] === BYTE.LF) {
    dataStart += 2;
  } else if (bytes[dataStart] === BYTE.LF || bytes[dataStart] === BYTE.CR) {
    dataStart += 1;
  }

  const declared = integerOf(dictGet(dict, 'Length'));
  if (declared !== null && declared >= 0 && dataStart + declared <= bytes.length) {
    const next = endstreamAfter(bytes, dataStart + declared);
    if (next >= 0) {
      return { dataStart, dataEnd: dataStart + declared, next };
    }
  }

  const found = finder.find(dataStart);
  if (found < 0) {
    return { dataStart, dataEnd: bytes.length, next: bytes.length };
  }
  let dataEnd = found;
  if (dataEnd > dataStart && bytes[dataEnd - 1] === BYTE.LF) {
    dataEnd--;
  }
  if (dataEnd > dataStart && bytes[dataEnd - 1] === BYTE.CR) {
    dataEnd--;
  }
  return { dataStart, dataEnd, next: found + ENDSTREAM.length };
}

/** A work budget shared by several lexers, so repeated parsing cannot multiply the work. */
export interface TokenBudget {
  /** Tokens left. */
  remaining: number;
  /** Bytes left to read. Unterminated strings make few tokens but read the rest of the file. */
  bytes?: number;
}

export interface IndexOptions {
  readonly maxObjects: number;
  readonly limits?: ParseLimits;
  readonly budget?: TokenBudget;
  /** Polled while indexing; returning true stops early (time limit). */
  readonly shouldStop?: () => boolean;
}

export interface TrailerDictionary {
  readonly value: PdfValue;
  /** False when the trailer lies inside an object or stream data, where it may be a decoy. */
  readonly betweenObjects: boolean;
}

export interface ObjectIndex {
  /** Every definition found, in file order. Later definitions of a number do not hide earlier ones. */
  readonly definitions: PdfObject[];
  /**
   * Objects written inside other objects: in stream data, strings or comments. They look inert,
   * but a cross-reference entry may point straight at them, and readers follow it.
   */
  readonly embedded: PdfObject[];
  /** Dictionaries found between objects, for example after an unrecognizable object header. */
  readonly loose: PdfValue[];
  /** Trailer dictionaries found anywhere in the file. */
  readonly trailers: TrailerDictionary[];
  readonly truncated: boolean;
  readonly stopped: boolean;
  /** Objects that hit the per-object token limit and were only partly parsed. */
  readonly oversized: number;
}

function lexerLimits(limits: ParseLimits, budget: TokenBudget): ParseLimits {
  return { ...limits, maxTokens: Math.max(0, Math.min(limits.maxTokens, budget.remaining)) };
}

function isSpent(budget: TokenBudget): boolean {
  return budget.remaining <= 0 || (budget.bytes ?? 1) <= 0;
}

/**
 * Indexes the indirect objects written directly in the file, by scanning for object headers
 * (as PDF readers do when they repair a file). Objects inside stream data are kept apart from
 * regular ones. Every definition is kept: an incremental update, or a decoy, can define the same
 * object number several times, and callers decide how to combine them.
 */
class FileIndexer {
  private readonly bytes: Uint8Array;
  private readonly options: IndexOptions;
  private readonly limits: ParseLimits;
  private readonly budget: TokenBudget;
  private readonly finder: EndstreamFinder;
  private readonly definitions: PdfObject[] = [];
  private readonly embedded: PdfObject[] = [];
  private readonly loose: PdfValue[] = [];
  private readonly trailers: TrailerDictionary[] = [];
  private readonly trailersBetweenObjects = new Set<number>();
  private bytesSinceCheck = STOP_CHECK_BYTES;
  private objectsSinceCheck = 0;
  private truncated = false;
  private stopped = false;
  private oversized = 0;

  constructor(bytes: Uint8Array, options: IndexOptions) {
    this.bytes = bytes;
    this.options = options;
    this.limits = options.limits ?? DEFAULT_PARSE_LIMITS;
    this.budget = options.budget ?? { remaining: Number.POSITIVE_INFINITY };
    this.finder = new EndstreamFinder(bytes);
  }

  run(): ObjectIndex {
    this.indexObjects();
    this.indexTrailers();
    return {
      definitions: this.definitions,
      embedded: this.embedded,
      loose: this.loose,
      trailers: this.trailers,
      truncated: this.truncated,
      stopped: this.stopped,
      oversized: this.oversized,
    };
  }

  /** True when indexing must end: budget spent, time limit or object limit reached. */
  private mustStop(): boolean {
    if (this.stopped || this.truncated) {
      return true;
    }
    if (this.bytesSinceCheck >= STOP_CHECK_BYTES || this.objectsSinceCheck >= 256) {
      this.bytesSinceCheck = 0;
      this.objectsSinceCheck = 0;
      this.stopped = this.options.shouldStop?.() === true;
    }
    this.stopped ||= isSpent(this.budget);
    return this.stopped;
  }

  private charge(lexer: PdfLexer, start: number): void {
    const read = lexer.position - start;
    this.budget.remaining -= lexer.tokensRead;
    if (this.budget.bytes !== undefined) {
      this.budget.bytes -= read;
    }
    this.bytesSinceCheck += read;
  }

  private indexObjects(): void {
    let position = 0;
    let gapStart: number | null = 0;
    while (!this.mustStop()) {
      const header = findNextObjectHeader(this.bytes, position);
      if (gapStart !== null) {
        this.collectLoose(gapStart, header?.start ?? this.bytes.length);
      }
      if (header === null) {
        return;
      }
      if (this.definitions.length >= this.options.maxObjects) {
        this.truncated = true;
        return;
      }
      const parsed = this.parseObject(header);
      this.definitions.push(parsed.object);
      this.indexEmbedded(header.bodyStart, parsed.next);
      // An object that never ended (unterminated string, token limit, truncation) gives no next
      // position. Keep looking for later objects instead of giving up on the rest of the file.
      position = parsed.next ?? header.bodyStart;
      gapStart = parsed.next;
    }
  }

  private parseObject(header: ObjectHeader): { object: PdfObject; next: number | null } {
    this.objectsSinceCheck++;
    const limits = lexerLimits(this.limits, this.budget);
    const lexer = new PdfLexer(this.bytes, header.bodyStart, this.bytes.length, limits);
    const value = parseValue(lexer, limits) ?? NULL_VALUE;
    const following = lexer.next();
    this.charge(lexer, header.bodyStart);
    if (lexer.tokensRead >= limits.maxTokens) {
      this.oversized++;
    }
    let stream: PdfStream | null = null;
    let next: number | null = null;
    if (following.kind === 'keyword' && following.value === 'stream') {
      const located = locateStreamData(this.bytes, following.end, value, this.finder);
      stream = { buffer: this.bytes, dataStart: located.dataStart, dataEnd: located.dataEnd };
      next = located.next;
    } else if (following.kind !== 'eof') {
      next = Math.max(header.bodyStart, following.start);
    }
    const { number, generation } = header;
    return { object: { number, generation, value, stream, source: 'file' }, next };
  }

  private indexEmbedded(from: number, to: number | null): void {
    if (to === null) {
      return;
    }
    let position = from;
    while (!this.mustStop()) {
      const header = findNextObjectHeader(this.bytes, position, to);
      if (header === null) {
        return;
      }
      if (this.embedded.length >= this.options.maxObjects) {
        this.truncated = true;
        return;
      }
      this.embedded.push(this.parseObject(header).object);
      position = header.bodyStart;
    }
  }

  private collectLoose(from: number, to: number): void {
    if (from >= to) {
      return;
    }
    const limits = { ...this.limits, maxTokens: Math.max(0, this.budget.remaining) };
    const lexer = new PdfLexer(this.bytes, from, to, limits);
    let afterTrailer = false;
    for (let token = lexer.next(); token.kind !== 'eof'; token = lexer.next()) {
      if (token.kind === 'dict-start') {
        lexer.pushBack(token);
        const value = parseValue(lexer, limits);
        // Trailer dictionaries are collected separately.
        if (value !== null && !afterTrailer) {
          this.loose.push(value);
        }
        afterTrailer = false;
      } else {
        afterTrailer = token.kind === 'keyword' && token.value === 'trailer';
        if (afterTrailer) {
          this.trailersBetweenObjects.add(token.start);
        }
      }
    }
    this.charge(lexer, from);
  }

  private indexTrailers(): void {
    let from = 0;
    while (!this.mustStop()) {
      const found = indexOfBytes(this.bytes, TRAILER, from);
      if (found < 0) {
        return;
      }
      from = found + TRAILER.length;
      const limits = lexerLimits(this.limits, this.budget);
      const lexer = new PdfLexer(this.bytes, from, this.bytes.length, limits);
      if (lexer.peek().kind === 'dict-start') {
        if (this.trailers.length >= MAX_TRAILERS) {
          this.stopped = true;
          return;
        }
        const value = parseValue(lexer, limits) ?? NULL_VALUE;
        const betweenObjects = this.trailersBetweenObjects.has(found);
        this.trailers.push({ value, betweenObjects });
      }
      this.charge(lexer, from);
    }
  }
}

export function indexFileObjects(bytes: Uint8Array, options: IndexOptions): ObjectIndex {
  return new FileIndexer(bytes, options).run();
}

/**
 * Parses the objects stored in a decoded object stream (`/Type /ObjStm`): a header of `/N`
 * pairs of object numbers and offsets, followed by the objects from offset `/First`. Anything
 * that cannot be read is reported through `limits.onLoss`.
 */
export function parseObjectStream(
  decoded: Uint8Array,
  dict: PdfValue,
  maxObjects: number,
  limits: ParseLimits = DEFAULT_PARSE_LIMITS,
  budget: TokenBudget = { remaining: limits.maxTokens },
): PdfObject[] {
  const count = integerOf(dictGet(dict, 'N'));
  const first = integerOf(dictGet(dict, 'First'));
  if (count === null || first === null || count < 0 || first < 0 || first > decoded.length) {
    limits.onLoss?.();
    return [];
  }
  const header = new PdfLexer(decoded, 0, first, limits);
  const objects: PdfObject[] = [];
  // Several header entries may point at the same offset; parse each offset only once.
  const parsed = new Map<number, PdfValue>();
  for (let index = 0; ; index++) {
    const numberToken = header.next();
    const offsetToken = header.next();
    if (numberToken.kind !== 'number' || offsetToken.kind !== 'number') {
      // Entries beyond /N are read too, but only missing ones are a problem.
      if (index < count) {
        limits.onLoss?.();
      }
      break;
    }
    if (index >= maxObjects || isSpent(budget)) {
      limits.onLoss?.();
      break;
    }
    const offset = first + offsetToken.value;
    if (!Number.isSafeInteger(offset) || offset < first || offset >= decoded.length) {
      limits.onLoss?.();
      continue;
    }
    let value = parsed.get(offset);
    if (value === undefined) {
      const objectLimits = lexerLimits(limits, budget);
      const lexer = new PdfLexer(decoded, offset, decoded.length, objectLimits);
      value = parseValue(lexer, objectLimits) ?? NULL_VALUE;
      budget.remaining -= lexer.tokensRead;
      if (budget.bytes !== undefined) {
        budget.bytes -= lexer.position - offset;
      }
      if (lexer.tokensRead >= objectLimits.maxTokens) {
        limits.onLoss?.();
      }
      parsed.set(offset, value);
    }
    objects.push({
      number: numberToken.value,
      generation: 0,
      value,
      stream: null,
      source: 'object-stream',
    });
  }
  return objects;
}
