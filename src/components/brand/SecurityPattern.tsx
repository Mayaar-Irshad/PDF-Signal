const WIDTH = 1600;
const HEIGHT = 640;
const STEP = 40;

/**
 * One bundle of waves: each line is the one before it, moved a little along both waves. The
 * points are joined by quadratic curves through their midpoints, so the lines have no corners.
 */
function waves(lines: number, centre: number, amplitude: number, length: number, shift: number) {
  let path = '';
  for (let line = 0; line < lines; line++) {
    const heightAt = (x: number) =>
      centre +
      amplitude *
        Math.sin((2 * Math.PI * x) / length + line * shift) *
        Math.cos((2 * Math.PI * x) / (length * 2.7) + line * 0.045) +
      (line - lines / 2) * 3.2;
    path += `M${-STEP} ${heightAt(-STEP).toFixed(1)}`;
    for (let x = 0; x <= WIDTH + STEP; x += STEP) {
      const y = heightAt(x);
      const middle = (y + heightAt(x + STEP)) / 2;
      path += `Q${x} ${y.toFixed(1)} ${x + STEP / 2} ${middle.toFixed(1)}`;
    }
  }
  return path;
}

const PATTERN = waves(34, 210, 150, 760, 0.075) + waves(30, 450, 120, 540, -0.09);

/**
 * The wave pattern printed inside security envelopes and on cheques, as a quiet texture. It is
 * decoration only and takes its colour from the text around it.
 */
export function SecurityPattern({ className = '' }: { readonly className?: string }) {
  return (
    <svg
      className={`security-pattern ${className}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATTERN} />
    </svg>
  );
}
