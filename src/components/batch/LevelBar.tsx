import type { BatchItem } from '../../features/pdf-analysis/hooks/useBatchAnalysis';
import type { AssessmentLevel } from '../../features/pdf-analysis/types/analysis';

const LEVELS: readonly AssessmentLevel[] = [
  'high-risk',
  'multiple',
  'review',
  'inconclusive',
  'none-detected',
];

/** The share of each level among the files. The sentence beside it says the same in words. */
export function LevelBar({ items }: { readonly items: readonly BatchItem[] }) {
  const counts = LEVELS.map((level) => ({
    level,
    count: items.filter(
      ({ outcome }) => outcome.status === 'done' && outcome.analysis.assessment.level === level,
    ).length,
  }));
  return (
    <svg
      className="level-bar"
      viewBox={`0 0 ${items.length} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="level-bar__rest" width={items.length} height="1" />
      {counts.map(({ level, count }, index) => (
        <rect
          key={level}
          className={`level-bar__part level-bar__part--${level}`}
          x={counts.slice(0, index).reduce((total, part) => total + part.count, 0)}
          width={count}
          height="1"
        />
      ))}
    </svg>
  );
}
