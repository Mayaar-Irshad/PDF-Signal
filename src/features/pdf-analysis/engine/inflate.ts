/**
 * A small, tolerant zlib decoder (RFC 1950 and 1951), used when the browser's DecompressionStream
 * rejects a stream. Browsers discard output they already produced when they hit a bad checksum or
 * extra bytes after the data, while PDF readers accept such streams. This decoder keeps
 * everything up to the error and ignores checksums and trailing data. Output is bounded.
 */

export interface InflateResult {
  readonly bytes: Uint8Array;
  /** `ok`: the final block ended. `partial`: corrupt or cut short. `truncated`: output cap hit. */
  readonly status: 'ok' | 'partial' | 'truncated' | 'failed';
}

const MAX_CODE_LENGTH = 15;
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Canonical Huffman code: number of codes per length, and symbols ordered by code. */
interface Huffman {
  readonly counts: Uint16Array;
  readonly symbols: Uint16Array;
}

class CorruptDataError extends Error {}
class OutputLimitError extends Error {}

function buildHuffman(lengths: Uint8Array): Huffman {
  const counts = new Uint16Array(MAX_CODE_LENGTH + 1);
  for (const length of lengths) {
    counts[length] = (counts[length] ?? 0) + 1;
  }
  counts[0] = 0;
  const offsets = new Uint16Array(MAX_CODE_LENGTH + 2);
  let available = 1;
  for (let length = 1; length <= MAX_CODE_LENGTH; length++) {
    const count = counts[length] ?? 0;
    available = available * 2 - count;
    if (available < 0) {
      throw new CorruptDataError();
    }
    offsets[length + 1] = (offsets[length] ?? 0) + count;
  }
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((length, symbol) => {
    if (length > 0) {
      const at = offsets[length] ?? 0;
      symbols[at] = symbol;
      offsets[length] = at + 1;
    }
  });
  return { counts, symbols };
}

const FIXED_LITERALS = buildHuffman(
  Uint8Array.from({ length: 288 }, (_, symbol) =>
    symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8,
  ),
);
const FIXED_DISTANCES = buildHuffman(new Uint8Array(30).fill(5));

class Inflater {
  private readonly data: Uint8Array;
  private readonly maxBytes: number;
  private position = 2; // after the zlib header
  private bitBuffer = 0;
  private bitCount = 0;
  private output: Uint8Array;
  private length = 0;

  constructor(data: Uint8Array, maxBytes: number) {
    this.data = data;
    this.maxBytes = maxBytes;
    this.output = new Uint8Array(Math.min(maxBytes, Math.max(1024, data.length * 4)));
  }

  run(): InflateResult {
    let status: InflateResult['status'] = 'ok';
    try {
      let final = false;
      while (!final) {
        final = this.bits(1) === 1;
        this.block(this.bits(2));
      }
    } catch (error) {
      if (error instanceof OutputLimitError) {
        status = 'truncated';
      } else if (error instanceof CorruptDataError) {
        status = this.length > 0 ? 'partial' : 'failed';
      } else {
        throw error;
      }
    }
    return { bytes: this.output.slice(0, this.length), status };
  }

  private bits(count: number): number {
    while (this.bitCount < count) {
      const byte = this.data[this.position++];
      if (byte === undefined) {
        throw new CorruptDataError();
      }
      this.bitBuffer |= byte << this.bitCount;
      this.bitCount += 8;
    }
    const value = this.bitBuffer & ((1 << count) - 1);
    this.bitBuffer >>>= count;
    this.bitCount -= count;
    return value;
  }

  private symbol(code: Huffman): number {
    let value = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length <= MAX_CODE_LENGTH; length++) {
      value |= this.bits(1);
      const count = code.counts[length] ?? 0;
      if (value - count < first) {
        return code.symbols[index + (value - first)] ?? 0;
      }
      index += count;
      first = (first + count) << 1;
      value <<= 1;
    }
    throw new CorruptDataError();
  }

  private push(byte: number): void {
    if (this.length >= this.maxBytes) {
      throw new OutputLimitError();
    }
    if (this.length === this.output.length) {
      const grown = new Uint8Array(Math.min(this.maxBytes, this.output.length * 2));
      grown.set(this.output);
      this.output = grown;
    }
    this.output[this.length++] = byte;
  }

  private block(type: number): void {
    if (type === 0) {
      this.stored();
    } else if (type === 1) {
      this.compressed(FIXED_LITERALS, FIXED_DISTANCES);
    } else if (type === 2) {
      const [literals, distances] = this.dynamicCodes();
      this.compressed(literals, distances);
    } else {
      throw new CorruptDataError();
    }
  }

  private stored(): void {
    this.bitBuffer = 0;
    this.bitCount = 0;
    const length = this.bits(16);
    if (this.bits(16) !== (~length & 0xffff)) {
      throw new CorruptDataError();
    }
    for (let index = 0; index < length; index++) {
      this.push(this.bits(8));
    }
  }

  private dynamicCodes(): [Huffman, Huffman] {
    const literalCount = this.bits(5) + 257;
    const distanceCount = this.bits(5) + 1;
    const codeLengthCount = this.bits(4) + 4;
    const codeLengths = new Uint8Array(19);
    for (const symbol of CODE_LENGTH_ORDER.slice(0, codeLengthCount)) {
      codeLengths[symbol] = this.bits(3);
    }
    const code = buildHuffman(codeLengths);
    const lengths = new Uint8Array(literalCount + distanceCount);
    let index = 0;
    while (index < lengths.length) {
      const symbol = this.symbol(code);
      if (symbol < 16) {
        lengths[index++] = symbol;
        continue;
      }
      let value = 0;
      let repeat: number;
      if (symbol === 16) {
        if (index === 0) {
          throw new CorruptDataError();
        }
        value = lengths[index - 1] ?? 0;
        repeat = 3 + this.bits(2);
      } else {
        repeat = symbol === 17 ? 3 + this.bits(3) : 11 + this.bits(7);
      }
      if (index + repeat > lengths.length) {
        throw new CorruptDataError();
      }
      lengths.fill(value, index, index + repeat);
      index += repeat;
    }
    return [
      buildHuffman(lengths.subarray(0, literalCount)),
      buildHuffman(lengths.subarray(literalCount)),
    ];
  }

  private compressed(literals: Huffman, distances: Huffman): void {
    for (;;) {
      const symbol = this.symbol(literals);
      if (symbol < 256) {
        this.push(symbol);
        continue;
      }
      if (symbol === 256) {
        return;
      }
      const base = LENGTH_BASE[symbol - 257];
      if (base === undefined) {
        throw new CorruptDataError();
      }
      const length = base + this.bits(LENGTH_EXTRA[symbol - 257] ?? 0);
      const distanceSymbol = this.symbol(distances);
      const distanceBase = DISTANCE_BASE[distanceSymbol];
      if (distanceBase === undefined) {
        throw new CorruptDataError();
      }
      const distance = distanceBase + this.bits(Math.max(0, (distanceSymbol >> 1) - 1));
      if (distance > this.length) {
        throw new CorruptDataError();
      }
      for (let index = 0; index < length; index++) {
        this.push(this.output[this.length - distance] ?? 0);
      }
    }
  }
}

/** Inflates zlib data, keeping whatever could be decoded and at most `maxBytes` of output. */
export function inflateTolerant(data: Uint8Array, maxBytes: number): InflateResult {
  const method = (data[0] ?? 0) & 0x0f;
  const presetDictionary = ((data[1] ?? 0) & 0x20) !== 0;
  if (data.length < 3 || method !== 8 || presetDictionary) {
    return { bytes: new Uint8Array(0), status: 'failed' };
  }
  return new Inflater(data, maxBytes).run();
}
