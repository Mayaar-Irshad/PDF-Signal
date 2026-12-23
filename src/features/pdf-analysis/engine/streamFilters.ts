import { hexDigitValue, isPdfWhitespace } from './byteUtils';
import { inflateTolerant } from './inflate';
import type { PdfValue } from './pdfObjects';

/**
 * Bounded decoders for the stream filters that can hide text: FlateDecode (zlib, decoded with
 * the browser's built-in DecompressionStream), ASCIIHexDecode, ASCII85Decode and
 * RunLengthDecode. Output is capped, so a "decompression bomb" stops at the cap instead of
 * exhausting memory. Image and font filters are not decoded.
 */

export type DecodeStatus = 'ok' | 'partial' | 'truncated' | 'failed' | 'unsupported';

export interface DecodeResult {
  readonly bytes: Uint8Array;
  /**
   * `ok`: fully decoded. `partial`: the data was corrupt or ended early; what could be decoded
   * is returned. `truncated`: the output cap was reached. `failed`: nothing could be decoded.
   * `unsupported`: a filter is not supported here (or the browser lacks DecompressionStream).
   */
  readonly status: DecodeStatus;
}

// A Map, because names come from the file: an object lookup would also find inherited
// properties such as "constructor".
const FILTER_ALIASES: ReadonlyMap<string, string> = new Map([
  ['Fl', 'FlateDecode'],
  ['AHx', 'ASCIIHexDecode'],
  ['A85', 'ASCII85Decode'],
  ['RL', 'RunLengthDecode'],
  ['LZW', 'LZWDecode'],
  ['CCF', 'CCITTFaxDecode'],
  ['DCT', 'DCTDecode'],
]);

/** Row prediction applied before compression (`/DecodeParms`). */
export interface PredictorParams {
  readonly predictor: number;
  readonly colors: number;
  readonly bitsPerComponent: number;
  readonly columns: number;
}

/** Normalized filter names from a stream dictionary's /Filter entry. */
export function filtersOf(filter: PdfValue | undefined): string[] {
  if (filter === undefined) {
    return [];
  }
  const names = filter.type === 'array' ? filter.items : [filter];
  return names.flatMap((item) =>
    item.type === 'name' ? [FILTER_ALIASES.get(item.value) ?? item.value] : [],
  );
}

export function isDecompressionAvailable(): boolean {
  return typeof globalThis.DecompressionStream === 'function';
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/** Inflates zlib data, stopping once `maxBytes` of output have been produced. */
export async function inflateBounded(data: Uint8Array, maxBytes: number): Promise<DecodeResult> {
  if (!isDecompressionAvailable()) {
    return { bytes: new Uint8Array(0), status: 'unsupported' };
  }
  const decompressor = new DecompressionStream('deflate');
  const writer = decompressor.writable.getWriter();
  // Write and read concurrently; errors surface on the reader, so writer promises are ignored.
  writer.write(new Uint8Array(data)).catch(() => undefined);
  writer.close().catch(() => undefined);

  const reader = decompressor.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return { bytes: concat(chunks, total), status: 'ok' };
      }
      if (total + value.length > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total));
        total = maxBytes;
        await reader.cancel().catch(() => undefined);
        return { bytes: concat(chunks, total), status: 'truncated' };
      }
      chunks.push(value);
      total += value.length;
    }
  } catch {
    // Corrupt data or trailing garbage. The browser may have dropped output it had already
    // decoded, so decode again and keep everything up to the error.
    return inflateTolerant(data, maxBytes);
  }
}

export function decodeAsciiHex(data: Uint8Array, maxBytes: number): DecodeResult {
  const output = new Uint8Array(Math.min(maxBytes, Math.ceil(data.length / 2)));
  let length = 0;
  let high = -1;
  for (const byte of data) {
    if (byte === 0x3e) {
      break;
    }
    const value = hexDigitValue(byte);
    if (value < 0) {
      if (!isPdfWhitespace(byte)) {
        return { bytes: output.slice(0, length), status: 'partial' };
      }
      continue;
    }
    if (high < 0) {
      high = value;
    } else {
      if (length >= output.length) {
        return { bytes: output.slice(0, length), status: 'truncated' };
      }
      output[length++] = high * 16 + value;
      high = -1;
    }
  }
  if (high >= 0 && length < output.length) {
    output[length++] = high * 16;
  }
  return { bytes: output.slice(0, length), status: 'ok' };
}

export function decodeAscii85(data: Uint8Array, maxBytes: number): DecodeResult {
  const output = new Uint8Array(Math.min(maxBytes, Math.ceil((data.length * 4) / 5) + 4));
  let length = 0;
  const group: number[] = [];
  const emit = (count: number): boolean => {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      value = value * 85 + (group[index] ?? 84);
    }
    for (let index = 0; index < count; index++) {
      if (length >= output.length) {
        return false;
      }
      output[length++] = Math.floor(value / 256 ** (3 - index)) & 0xff;
    }
    return true;
  };
  for (const byte of data) {
    if (byte === 0x7e) {
      break; // '~>' end marker
    }
    if (isPdfWhitespace(byte)) {
      continue;
    }
    if (byte === 0x7a && group.length === 0) {
      group.push(0, 0, 0, 0, 0); // 'z' = four zero bytes
    } else if (byte >= 0x21 && byte <= 0x75) {
      group.push(byte - 0x21);
    } else {
      return { bytes: output.slice(0, length), status: 'partial' };
    }
    if (group.length === 5) {
      if (!emit(4)) {
        return { bytes: output.slice(0, length), status: 'truncated' };
      }
      group.length = 0;
    }
  }
  if (group.length > 1 && !emit(group.length - 1)) {
    return { bytes: output.slice(0, length), status: 'truncated' };
  }
  return { bytes: output.slice(0, length), status: 'ok' };
}

export function decodeRunLength(data: Uint8Array, maxBytes: number): DecodeResult {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let index = 0;
  while (index < data.length) {
    const code = data[index++] ?? 128;
    if (code === 128) {
      break;
    }
    const chunk =
      code < 128
        ? data.subarray(index, index + code + 1)
        : new Uint8Array(257 - code).fill(data[index] ?? 0);
    index += code < 128 ? code + 1 : 1;
    if (total + chunk.length > maxBytes) {
      chunks.push(chunk.subarray(0, maxBytes - total));
      return { bytes: concat(chunks, maxBytes), status: 'truncated' };
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { bytes: concat(chunks, total), status: 'ok' };
}

function isIntegerBetween(value: number, minimum: number, maximum: number): boolean {
  return Number.isInteger(value) && value >= minimum && value <= maximum;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) {
    return left;
  }
  return toUp <= toUpLeft ? up : upLeft;
}

/** Reverses a PNG (10 and up) or 8-bit TIFF (2) predictor; null when it is not supported. */
export function undoPredictor(data: Uint8Array, params: PredictorParams): Uint8Array | null {
  const { predictor, colors, bitsPerComponent, columns } = params;
  if (predictor === 1) {
    return data;
  }
  if (
    !isIntegerBetween(colors, 1, 64) ||
    ![1, 2, 4, 8, 16].includes(bitsPerComponent) ||
    !isIntegerBetween(columns, 1, 2 ** 24)
  ) {
    return null;
  }
  const pixelBytes = Math.max(1, Math.ceil((colors * bitsPerComponent) / 8));
  const rowBytes = Math.ceil((columns * colors * bitsPerComponent) / 8);
  if (predictor === 2 && bitsPerComponent === 8) {
    const output = data.slice();
    for (let index = 0; index < output.length; index++) {
      if (index % rowBytes >= pixelBytes) {
        output[index] = (output[index] ?? 0) + (output[index - pixelBytes] ?? 0);
      }
    }
    return output;
  }
  if (!isIntegerBetween(predictor, 10, 15)) {
    return null;
  }
  const rows = Math.ceil(data.length / (rowBytes + 1));
  const output = new Uint8Array(data.length - rows);
  let target = 0;
  for (let source = 0; source < data.length;) {
    const type = data[source++] ?? 0;
    const rowStart = target;
    const rowEnd = Math.min(rowStart + rowBytes, output.length);
    for (; target < rowEnd; target++) {
      const left = target - rowStart >= pixelBytes ? (output[target - pixelBytes] ?? 0) : 0;
      const up = rowStart > 0 ? (output[target - rowBytes] ?? 0) : 0;
      const upLeft =
        rowStart > 0 && target - rowStart >= pixelBytes
          ? (output[target - rowBytes - pixelBytes] ?? 0)
          : 0;
      const prediction =
        type === 1
          ? left
          : type === 2
            ? up
            : type === 3
              ? (left + up) >> 1
              : type === 4
                ? paeth(left, up, upLeft)
                : 0;
      output[target] = (data[source++] ?? 0) + prediction;
    }
  }
  return output;
}

/** Applies a filter chain in order, keeping every intermediate result within `maxBytes`. */
export async function decodeStream(
  data: Uint8Array,
  filters: readonly string[],
  maxBytes: number,
  /** Predictor settings, aligned with `filters`; only Flate uses them. */
  predictors: readonly (PredictorParams | null)[] = [],
): Promise<DecodeResult> {
  let current: DecodeResult = { bytes: data, status: 'ok' };
  for (const [index, filter] of filters.entries()) {
    let next: DecodeResult;
    switch (filter) {
      case 'FlateDecode':
        next = await inflateBounded(current.bytes, maxBytes);
        break;
      case 'ASCIIHexDecode':
        next = decodeAsciiHex(current.bytes, maxBytes);
        break;
      case 'ASCII85Decode':
        next = decodeAscii85(current.bytes, maxBytes);
        break;
      case 'RunLengthDecode':
        next = decodeRunLength(current.bytes, maxBytes);
        break;
      default:
        return { bytes: new Uint8Array(0), status: 'unsupported' };
    }
    if (next.status === 'failed' || next.status === 'unsupported') {
      return next;
    }
    const predictor = predictors[index];
    if (filter === 'FlateDecode' && predictor != null) {
      const restored = undoPredictor(next.bytes, predictor);
      if (restored === null) {
        return { bytes: new Uint8Array(0), status: 'unsupported' };
      }
      next = { bytes: restored, status: next.status };
    }
    current = { bytes: next.bytes, status: current.status === 'ok' ? next.status : current.status };
  }
  if (current.bytes.length > maxBytes) {
    return { bytes: current.bytes.subarray(0, maxBytes), status: 'truncated' };
  }
  return current;
}
