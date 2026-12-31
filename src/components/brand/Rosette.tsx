import { useId } from 'react';

const SIZE = 1000;
const POINTS_PER_LOBE = 12;

/** A closed line that swings in and out `lobes` times on its way round the centre. */
function lobedLine(radius: number, swing: number, lobes: number): string {
  const count = lobes * POINTS_PER_LOBE;
  const point = (step: number) => {
    const angle = (2 * Math.PI * step) / count;
    const distance = radius + swing * Math.sin(lobes * angle);
    return [distance * Math.cos(angle), distance * Math.sin(angle)] as const;
  };
  const middle = (step: number) => {
    const [x1, y1] = point(step);
    const [x2, y2] = point(step + 1);
    return `${((x1 + x2) / 2).toFixed(1)} ${((y1 + y2) / 2).toFixed(1)}`;
  };
  let path = `M${middle(-1)}`;
  for (let step = 0; step < count; step++) {
    const [x, y] = point(step);
    path += `Q${x.toFixed(1)} ${y.toFixed(1)} ${middle(step)}`;
  }
  return `${path}Z`;
}

/** Each ring repeats one line, turned a little every time, until the lines weave a net. */
const RINGS = [
  { lobes: 9, copies: 20, path: lobedLine(405, 90, 9) },
  { lobes: 12, copies: 14, path: lobedLine(292, 52, 12) },
  { lobes: 8, copies: 14, path: lobedLine(170, 64, 8) },
] as const;

/**
 * The rosette of banknotes and certificates, engraved so that a copy cannot reproduce it. It
 * lies behind the paper on the coloured areas and is decoration only.
 */
export function Rosette({ className = '' }: { readonly className?: string }) {
  const id = useId();
  return (
    <div className="rosette-area" aria-hidden="true">
      <svg
        className={`rosette ${className}`}
        viewBox={`${-SIZE / 2} ${-SIZE / 2} ${SIZE} ${SIZE}`}
        focusable="false"
      >
        <defs>
          {RINGS.map((ring, index) => (
            <path key={ring.path} id={`${id}${index}`} d={ring.path} />
          ))}
        </defs>
        {RINGS.map((ring, index) =>
          Array.from({ length: ring.copies }, (_, copy) => (
            <use
              key={`${index} ${copy}`}
              href={`#${id}${index}`}
              transform={`rotate(${((360 / ring.lobes / ring.copies) * copy).toFixed(3)})`}
            />
          )),
        )}
      </svg>
    </div>
  );
}
