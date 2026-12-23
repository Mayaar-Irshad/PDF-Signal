import type { FileMap, FileMapCell } from '../../features/pdf-analysis/types/analysis';

/**
 * The layout of a made-up document, drawn on the drop target: a header and page objects, a few
 * text and image streams, and the structure at the end of the file.
 */
const LAYOUT: readonly (readonly [FileMapCell, number])[] = [
  ['structure', 31],
  ['text', 52],
  ['structure', 9],
  ['data', 214],
  ['structure', 14],
  ['text', 38],
  ['structure', 6],
  ['data', 97],
  ['structure', 21],
  ['data', 163],
  ['structure', 11],
  ['text', 45],
  ['data', 58],
  ['structure', 44],
];

export const EXAMPLE_MAP: FileMap = {
  columns: 24,
  rows: 34,
  cells: LAYOUT.flatMap(([kind, count]) => new Array<FileMapCell>(count).fill(kind)),
  markers: [],
  markersOmitted: 0,
};
