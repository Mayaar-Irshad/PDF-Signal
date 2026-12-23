import type { FileMap, FileMapCell, FileMapMarker } from '../types/analysis';
import type { ScanObserver } from './scanKeywords';

/** The map has the proportions of an A4 page: 24 square cells across, 34 down. */
export const FILE_MAP_COLUMNS = 24;
export const FILE_MAP_ROWS = 34;

const MAX_MARKERS = 400;
/** Bytes inspected per cell; enough to tell readable from binary content. */
const SAMPLES_PER_CELL = 256;
/** Smaller cells hold too few bytes to call their content out of place. */
const MIN_STRAY_CELL_BYTES = 64;
/** Share of unreadable bytes above which content counts as binary. */
const BINARY_SHARE = 0.15;

function isReadable(byte: number): boolean {
  return (byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

/**
 * Builds a small picture of how a file is laid out: which parts are document structure, which
 * are stream data, and where the notable keywords are. It holds no content from the file, only
 * the kind of each region and the offsets of keywords that the scan already counts.
 */
export class FileMapBuilder implements ScanObserver {
  private readonly bytes: Uint8Array;
  private readonly cellCount: number;
  /** Bytes of stream data per cell. */
  private readonly streamBytes: Float64Array;
  private readonly markers: FileMapMarker[] = [];
  private markersOmitted = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.cellCount = Math.min(bytes.length, FILE_MAP_COLUMNS * FILE_MAP_ROWS);
    this.streamBytes = new Float64Array(this.cellCount);
  }

  onStreamData(from: number, to: number): void {
    if (to <= from) {
      return;
    }
    const last = this.cellAt(to - 1);
    for (let cell = this.cellAt(from); cell <= last; cell++) {
      const overlap = Math.min(to, this.startOf(cell + 1)) - Math.max(from, this.startOf(cell));
      this.streamBytes[cell] = (this.streamBytes[cell] ?? 0) + overlap;
    }
  }

  onNameKeyword(name: string, offset: number): void {
    if (this.markers.length < MAX_MARKERS) {
      this.markers.push({ name, offset, cell: this.cellAt(offset) });
    } else {
      this.markersOmitted++;
    }
  }

  /**
   * @param contentStart offset of the PDF header
   * @param contentEnd offset just after the last `%%EOF` marker
   */
  build(contentStart: number, contentEnd: number): FileMap {
    const cells: FileMapCell[] = [];
    for (let cell = 0; cell < this.cellCount; cell++) {
      cells.push(this.kindOf(cell, contentStart, contentEnd));
    }
    return {
      columns: FILE_MAP_COLUMNS,
      rows: FILE_MAP_ROWS,
      cells,
      markers: this.markers,
      markersOmitted: this.markersOmitted,
    };
  }

  private cellAt(offset: number): number {
    return Math.floor((offset * this.cellCount) / this.bytes.length);
  }

  private startOf(cell: number): number {
    return Math.ceil((cell * this.bytes.length) / this.cellCount);
  }

  private kindOf(cell: number, contentStart: number, contentEnd: number): FileMapCell {
    const from = this.startOf(cell);
    const to = this.startOf(cell + 1);
    if (to <= contentStart || from >= contentEnd) {
      return 'outside';
    }
    const binary = this.isBinary(from, to);
    const streamBytes = this.streamBytes[cell] ?? 0;
    if (streamBytes * 2 > to - from) {
      return binary ? 'data' : 'text';
    }
    // A cell on the edge of a stream is binary because of the stream, not out of place.
    return binary && streamBytes === 0 && to - from >= MIN_STRAY_CELL_BYTES ? 'stray' : 'structure';
  }

  private isBinary(from: number, to: number): boolean {
    const step = Math.max(1, Math.floor((to - from) / SAMPLES_PER_CELL));
    let inspected = 0;
    let unreadable = 0;
    for (let index = from; index < to; index += step) {
      inspected++;
      if (!isReadable(this.bytes[index] ?? 0)) {
        unreadable++;
      }
    }
    return unreadable > inspected * BINARY_SHARE;
  }
}
