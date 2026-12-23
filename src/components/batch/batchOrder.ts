import type { BatchItem } from '../../features/pdf-analysis/hooks/useBatchAnalysis';
import type { AssessmentLevel } from '../../features/pdf-analysis/types/analysis';
import { LEVEL_LABELS } from '../results/labels';

const LEVEL_ORDER: Record<AssessmentLevel, number> = {
  'high-risk': 0,
  multiple: 1,
  review: 2,
  inconclusive: 3,
  'none-detected': 6,
};
const STATUS_ORDER = { 'needs-force': 4, failed: 5, blocked: 5, scanning: 7, waiting: 8 } as const;

function orderOf({ outcome }: BatchItem): number {
  return outcome.status === 'done'
    ? LEVEL_ORDER[outcome.analysis.assessment.level]
    : STATUS_ORDER[outcome.status];
}

/** Worst first; files that rank the same keep the order in which they were added. */
export function sortByUrgency(items: readonly BatchItem[]): BatchItem[] {
  return [...items].sort((left, right) => orderOf(left) - orderOf(right) || left.id - right.id);
}

export function isPending({ outcome }: BatchItem): boolean {
  return outcome.status === 'waiting' || outcome.status === 'scanning';
}

/** For example "2 high risk, 1 multiple indicators, 9 no indicators detected, 1 not scanned". */
export function describeBatch(items: readonly BatchItem[]): string {
  const levels = Object.keys(LEVEL_ORDER) as AssessmentLevel[];
  const parts = levels.flatMap((level) => {
    const count = items.filter(
      ({ outcome }) => outcome.status === 'done' && outcome.analysis.assessment.level === level,
    ).length;
    return count === 0 ? [] : [`${count} ${LEVEL_LABELS[level].toLowerCase()}`];
  });
  const unscanned = items.filter((item) => item.outcome.status !== 'done').length;
  return [...parts, ...(unscanned === 0 ? [] : [`${unscanned} not scanned`])].join(', ');
}

/** Why a file has no result. */
export function reasonFor({ outcome }: BatchItem): string {
  if (outcome.status === 'blocked' || outcome.status === 'failed') {
    return outcome.message;
  }
  return outcome.status === 'needs-force' ? 'The file has no PDF header.' : 'Not finished.';
}
