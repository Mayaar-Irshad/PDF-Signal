import type { EntropyStatistics } from '../types/analysis';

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

const LANES = 4;

/**
 * Adds the bytes in `[from, to)` to a histogram. The four bytes of each 32-bit word go to
 * separate 256-bucket lanes, so neighbouring equal bytes do not wait for each other's update.
 */
function countBytes(bytes: Uint8Array, from: number, to: number, lanes: Uint32Array): void {
  let index = from;
  while (index < to && (bytes.byteOffset + index) % LANES !== 0) {
    const byte = bytes[index++] ?? 0;
    lanes[byte] = (lanes[byte] ?? 0) + 1;
  }
  if (index === to) {
    return;
  }
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset + index, (to - index) >> 2);
  const { length } = words;
  // An indexed loop: iterating a typed array with for-of is several times slower here.
  for (let at = 0; at < length; at++) {
    const word = words[at] ?? 0;
    const first = word & 0xff;
    const second = 256 + ((word >>> 8) & 0xff);
    const third = 512 + ((word >>> 16) & 0xff);
    const fourth = 768 + (word >>> 24);
    lanes[first] = (lanes[first] ?? 0) + 1;
    lanes[second] = (lanes[second] ?? 0) + 1;
    lanes[third] = (lanes[third] ?? 0) + 1;
    lanes[fourth] = (lanes[fourth] ?? 0) + 1;
  }
  for (index += length * LANES; index < to; index++) {
    const byte = bytes[index] ?? 0;
    lanes[byte] = (lanes[byte] ?? 0) + 1;
  }
}

function bucketsOf(lanes: Uint32Array): Float64Array {
  const buckets = new Float64Array(256);
  for (const [index, count] of lanes.entries()) {
    buckets[index & 0xff] = (buckets[index & 0xff] ?? 0) + count;
  }
  return buckets;
}

/**
 * Port of pdfid.py `cEntropy`: byte histograms for bytes PDFiD classifies as stream data
 * (between a `stream` keyword and the next `endstream`) and for all other bytes. Whole ranges
 * are added at once; the totals equal those of PDFiD's byte-by-byte bookkeeping.
 */
export class EntropyAccumulator {
  private readonly stream = new Uint32Array(256 * LANES);
  private readonly nonStream = new Uint32Array(256 * LANES);

  addRange(bytes: Uint8Array, from: number, to: number, insideStream: boolean): void {
    countBytes(bytes, from, Math.max(from, to), insideStream ? this.stream : this.nonStream);
  }

  /**
   * Computes the statistics. PDFiD raises ZeroDivisionError when there are no bytes at all;
   * PDF Signal reports null entropy instead.
   */
  calculate(): EntropyStatistics {
    const stream = bucketsOf(this.stream);
    const nonStream = bucketsOf(this.nonStream);
    const all = stream.map((count, byte) => count + (nonStream[byte] ?? 0));
    const totalBytes = sum(all);
    const streamBytes = sum(stream);
    const nonStreamBytes = sum(nonStream);
    return {
      totalBytes,
      totalEntropy: totalBytes > 0 ? shannonEntropy(all, totalBytes) : null,
      streamBytes,
      streamEntropy: streamBytes > 0 ? shannonEntropy(stream, streamBytes) : null,
      nonStreamBytes,
      nonStreamEntropy: nonStreamBytes > 0 ? shannonEntropy(nonStream, nonStreamBytes) : null,
    };
  }
}
