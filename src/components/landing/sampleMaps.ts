import type { SampleDefinition } from '../../features/samples/samplePdfs';
import type {
  FileMap,
  FileMapCell,
  FileMapMarker,
} from '../../features/pdf-analysis/types/analysis';

function sampleMap(
  runs: readonly (readonly [FileMapCell, number])[],
  markers: readonly (readonly [string, number])[],
): FileMap {
  return {
    columns: 24,
    rows: 34,
    cells: runs.flatMap(([kind, count]) => new Array<FileMapCell>(count).fill(kind)),
    markers: markers.map(([name, offset]): FileMapMarker => ({ name, offset, cell: offset })),
    markersOmitted: 0,
  };
}

/**
 * The maps the scanner draws for the built-in samples, so that each can show its picture before
 * it is scanned. A test compares them with the engine.
 */
export const SAMPLE_MAPS: Record<SampleDefinition['id'], FileMap> = {
  clean: sampleMap([['structure', 335]], [['/Page', 138]]),
  'auto-javascript': sampleMap(
    [['structure', 481]],
    [
      ['/OpenAction', 54],
      ['/Page', 156],
      ['/JavaScript', 238],
      ['/JS', 250],
    ],
  ),
  'hidden-javascript': sampleMap(
    [
      ['structure', 297],
      ['data', 137],
      ['structure', 181],
    ],
    [
      ['/Page', 161],
      ['/ObjStm', 232],
    ],
  ),
};
