const COLUMNS = 7;
const CELL = 6;
const MARGIN = 5;

/**
 * Small drawings in the style of the file map. One character per cell:
 * `-` structure, `=` readable data, `#` compressed data, `!` danger mark, `?` review mark.
 */
const DRAWINGS = {
  start: ['--!----', '-------', '=======', '=======', '=====--', '-------', '----   '],
  script: ['-------', '--=====', '==!====', '====!==', '=!=====', '===----', '----   '],
  launch: ['-------', '-------', '--====-', '-------', '-------', '-----!-', '----   '],
  attachment: ['-------', '-------', '--#####', '###?###', '#######', '####---', '----   '],
  disguise: ['-------', '-?-?-?-', '-------', '--====-', '-------', '-------', '----   '],
  packed: ['-------', '--#####', '#######', '##!#!##', '#######', '###----', '----   '],
} as const;

export type FindKind = keyof typeof DRAWINGS;

const FILLS: Readonly<Record<string, string>> = {
  '-': 'structure',
  '=': 'text',
  '#': 'data',
  '!': 'structure',
  '?': 'structure',
};

/** Decoration beside a kind of finding: where in a file it would be marked. */
export function FindGlyph({ kind }: { readonly kind: FindKind }) {
  const rows = DRAWINGS[kind];
  const cells = rows.flatMap((row, y) =>
    Array.from(row, (cell, x) => ({ cell, x: MARGIN + x * CELL, y: MARGIN + y * CELL })),
  );
  const width = COLUMNS * CELL + 2 * MARGIN;
  const height = rows.length * CELL + 2 * MARGIN + 8;
  return (
    <svg
      className="find-glyph"
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      <rect className="file-map__page" width={width} height={height} />
      {cells.map(({ cell, x, y }) => {
        const fill = FILLS[cell];
        return (
          fill !== undefined && (
            <rect
              key={`${x} ${y}`}
              className={`file-map__${fill}`}
              x={x}
              y={y}
              width={CELL}
              height={CELL - 1}
            />
          )
        );
      })}
      {cells.map(
        ({ cell, x, y }) =>
          (cell === '!' || cell === '?') && (
            <rect
              key={`${x} ${y}`}
              className={`file-map__mark file-map__mark--${cell === '!' ? 'danger' : 'review'}`}
              x={x - 1}
              y={y - 1.5}
              width={CELL + 2}
              height={CELL + 2}
            />
          ),
      )}
    </svg>
  );
}
