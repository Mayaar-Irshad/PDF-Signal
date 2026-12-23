import { useEffect, useState } from 'react';

/** Sections count as being read once their top passes this share of the window's height. */
const READING_LINE = 0.3;

/** The id of the section that is being read, for the section list beside it. */
export function useVisibleSection(ids: readonly string[]): string | null {
  const [visible, setVisible] = useState<string | null>(null);
  const key = ids.join(' ');

  useEffect(() => {
    const order = key.split(' ');
    let frame = 0;
    const update = () => {
      frame = 0;
      const page = document.documentElement;
      // The last sections may be too short to reach the line, so the end of the page counts too.
      const atEnd =
        window.scrollY > 0 && window.scrollY + window.innerHeight >= page.scrollHeight - 2;
      const line = window.innerHeight * READING_LINE;
      const passed = order.filter((id) => {
        const element = document.getElementById(id);
        return element !== null && element.getBoundingClientRect().top <= line;
      });
      setVisible((atEnd ? order.at(-1) : passed.at(-1)) ?? order[0] ?? null);
    };
    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(update);
      }
    };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [key]);

  return visible;
}
