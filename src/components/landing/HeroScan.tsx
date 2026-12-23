import type { KeywordInterpretation } from '../../features/pdf-analysis/types/analysis';
import { FileMapView } from '../results/FileMapView';
import { EXAMPLE_MAP } from './exampleMap';

const interpretation = (
  name: string,
  status: KeywordInterpretation['status'],
): KeywordInterpretation => ({ name, status, text: '', hiddenCount: 0 });

const INTERPRETATIONS = [
  interpretation('/OpenAction', 'danger'),
  interpretation('/JavaScript', 'danger'),
  interpretation('/EmbeddedFile', 'review'),
];

const NOTES = [
  { name: '/OpenAction', text: 'acts when opened', tone: 'danger' },
  { name: '/JavaScript', text: 'contains a script', tone: 'danger' },
  { name: '/EmbeddedFile', text: 'carries an attachment', tone: 'review' },
] as const;

/** Page geometry of FileMapView, in its own units. */
const CELL = 10;
const MARGIN = 14;
const PAGE_WIDTH = 268;
const NOTE_X = 300;

/** A made-up file being scanned: what PDF Signal does, shown instead of described. */
export function HeroScan() {
  return (
    <figure className="hero-scan" aria-labelledby="hero-scan-caption">
      <svg
        className="hero-scan__drawing"
        viewBox="0 0 470 376"
        aria-hidden="true"
        focusable="false"
      >
        <svg width="268" height="368">
          <FileMapView map={EXAMPLE_MAP} interpretations={INTERPRETATIONS} highRisk sweep />
        </svg>
        {NOTES.map((note, index) => {
          const cell = EXAMPLE_MAP.markers[index]?.cell ?? 0;
          const x = MARGIN + (cell % EXAMPLE_MAP.columns) * CELL + CELL + 2;
          const y = MARGIN + Math.floor(cell / EXAMPLE_MAP.columns) * CELL + CELL / 2 - 0.75;
          return (
            <g key={note.name} className={`hero-note hero-note--${index + 1}`}>
              <path
                className={`hero-note__line hero-note__line--${note.tone}`}
                d={`M${x} ${y}H${PAGE_WIDTH}`}
              />
              <path className="hero-note__line" d={`M${PAGE_WIDTH} ${y}H${NOTE_X - 8}`} />
              <text className="hero-note__name" x={NOTE_X} y={y + 4}>
                {note.name}
              </text>
              <text className="hero-note__text" x={NOTE_X} y={y + 21}>
                {note.text}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption id="hero-scan-caption" className="visually-hidden">
        Example of a scan: a file drawn as a page, with the places marked where it acts when opened,
        contains a script and carries an attachment.
      </figcaption>
    </figure>
  );
}
