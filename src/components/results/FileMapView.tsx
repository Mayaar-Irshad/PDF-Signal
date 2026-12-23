import type {
  FileMap,
  FileMapCell,
  KeywordInterpretation,
} from '../../features/pdf-analysis/types/analysis';
import { markerTone, type MarkerTone } from './markerTone';

/** Side of a cell and width of the page margin, in SVG units. */
const CELL = 10;
const MARGIN = 14;

const CELL_KINDS: readonly FileMapCell[] = ['structure', 'text', 'data', 'stray', 'outside'];

type Interpretations = readonly KeywordInterpretation[];
/** One path per kind: runs of equal cells in a row become a single rectangle. */
function cellPath(map: FileMap, kind: FileMapCell): string {
  let path = '';
  for (let start = 0; start < map.cells.length;) {
    const rowEnd = Math.min(map.cells.length, (Math.floor(start / map.columns) + 1) * map.columns);
    let end = start + 1;
    while (end < rowEnd && map.cells[end] === map.cells[start]) {
      end++;
    }
    if (map.cells[start] === kind) {
      const x = MARGIN + (start % map.columns) * CELL;
      const y = MARGIN + Math.floor(start / map.columns) * CELL;
      path += `M${x} ${y}h${(end - start) * CELL}v${CELL - 1.5}h-${(end - start) * CELL}z`;
    }
    start = end;
  }
  return path;
}

interface FileMapViewProps {
  readonly map: FileMap;
  readonly interpretations: Interpretations;
  readonly highRisk: boolean;
  /** Keyword to emphasize; the other markers step back. */
  readonly selected?: string | null;
  /** Description for assistive technology; without it the picture is decorative. */
  readonly label?: string;
  /** Let a scan line pass over the page once when it appears. */
  readonly sweep?: boolean;
}

const TONE_ORDER: Record<MarkerTone, number> = { context: 0, review: 1, caution: 2, danger: 3 };

/**
 * The file drawn as a page: every cell is an equal slice of its bytes, read left to right and
 * top to bottom like text. Nothing from the document is shown, only what kind of data is where.
 */
export function FileMapView({
  map,
  interpretations,
  highRisk,
  selected = null,
  label,
  sweep = false,
}: FileMapViewProps) {
  const width = map.columns * CELL + 2 * MARGIN;
  const height = map.rows * CELL + 2 * MARGIN;
  // One mark per cell and keyword; the most serious ones are drawn last, on top.
  const marks = [
    ...new Map(map.markers.map((marker) => [`${marker.cell} ${marker.name}`, marker])).values(),
  ]
    .map((marker) => ({ ...marker, tone: markerTone(marker.name, interpretations, highRisk) }))
    .sort((left, right) => TONE_ORDER[left.tone] - TONE_ORDER[right.tone]);

  return (
    <svg
      className={sweep ? 'file-map file-map--sweep' : 'file-map'}
      viewBox={`0 0 ${width} ${height}`}
      focusable="false"
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      <rect className="file-map__page" width={width} height={height} />
      {CELL_KINDS.map((kind) => (
        <path key={kind} className={`file-map__${kind}`} d={cellPath(map, kind)} />
      ))}
      {marks.map((mark) => (
        <rect
          key={`${mark.cell} ${mark.name}`}
          className={`file-map__mark file-map__mark--${mark.tone}${
            selected !== null && selected !== mark.name ? ' is-dimmed' : ''
          }`}
          x={MARGIN + (mark.cell % map.columns) * CELL - 1.5}
          y={MARGIN + Math.floor(mark.cell / map.columns) * CELL - 2}
          width={CELL + 3}
          height={CELL + 2.5}
        />
      ))}
      {sweep && (
        <g className="file-map__beam">
          <rect className="file-map__trail" y={-46} width={width} height={46} />
          <rect className="file-map__line" y={-1.5} width={width} height={2.5} />
        </g>
      )}
    </svg>
  );
}
