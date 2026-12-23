import type { KeywordInterpretation } from '../../features/pdf-analysis/types/analysis';

export type MarkerTone = 'danger' | 'caution' | 'review' | 'context';

/** Colour of a keyword, matching the keyword table. */
export function markerTone(
  name: string,
  interpretations: readonly KeywordInterpretation[],
  highRisk: boolean,
): MarkerTone {
  switch (interpretations.find((interpretation) => interpretation.name === name)?.status) {
    case 'danger':
      return highRisk ? 'danger' : 'caution';
    case 'review':
      return 'review';
    default:
      return 'context';
  }
}
