import type { ReactNode } from 'react';
import { RULE_DESCRIPTIONS } from '../../features/pdf-analysis/assessment/assessIndicators';
import type {
  Assessment,
  Finding,
  FindingSeverity,
} from '../../features/pdf-analysis/types/analysis';
import { SecurityPattern } from '../brand/SecurityPattern';
import { WarningIcon } from '../icons/WarningIcon';

const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  critical: 'High risk',
  priority: 'Priority',
  review: 'Review',
  informational: 'Context',
};

/** The marks of the file map, in the colours of the severity badges. */
const TALLY_SWATCHES = { critical: 'danger', priority: 'caution', review: 'review' } as const;

const RULE_GROUPS: readonly [string, readonly string[]][] = [
  ['High-risk findings', RULE_DESCRIPTIONS.critical],
  ['Priority findings', RULE_DESCRIPTIONS.priority],
  ['Review findings', RULE_DESCRIPTIONS.review],
  ['Context only', RULE_DESCRIPTIONS.informational],
  ['Overall result', RULE_DESCRIPTIONS.levels],
];

/**
 * Review findings that restate a more specific high-risk finding. They stay in the report but
 * are listed under that finding instead of as separate items.
 */
const COVERED_BY: Readonly<Record<string, readonly string[]>> = {
  'auto-javascript': ['javascript', 'automatic-action'],
  'auto-launch': ['launch', 'automatic-action'],
  'launch-executable': ['launch'],
  'executable-attachment': ['embedded-file'],
  'exploit-script-patterns': ['script-patterns'],
  'auto-network-share': ['automatic-action'],
  'document-level-javascript': ['javascript'],
};

function FindingItem({
  finding,
  related,
}: {
  readonly finding: Finding;
  readonly related: readonly Finding[];
}) {
  return (
    <li className={`finding finding--${finding.severity}`}>
      <span className={`badge badge--${finding.severity}`}>
        {finding.severity === 'critical' && <WarningIcon className="badge__icon" />}
        {SEVERITY_LABELS[finding.severity]}
      </span>
      <h4 className="finding__title">{finding.title}</h4>
      <p>{finding.detail}</p>
      <p className="finding__evidence">
        Evidence:{' '}
        {finding.evidence.map((item) => (
          <code key={item} className="evidence-chip">
            {item}
          </code>
        ))}
      </p>
      {related.length > 0 && (
        <p className="finding__related">
          Also flagged: {related.map((item) => item.title).join(', ')}.
        </p>
      )}
    </li>
  );
}

interface VerdictProps {
  readonly assessment: Assessment;
  /** Shown beside the verdict: the map of the file. */
  readonly children?: ReactNode;
}

/**
 * The interpreted triage result, kept separate from the raw keyword counts. It is stated once,
 * on a band in the colour of its level: what was found, what to do, and then the evidence.
 */
export function Verdict({ assessment, children }: VerdictProps) {
  const significant = assessment.findings.filter((finding) => finding.severity !== 'informational');
  const context = assessment.findings.filter((finding) => finding.severity === 'informational');
  const present = new Set(significant.map((finding) => finding.id));
  const coveredIds = new Set(
    [...present].flatMap((id) =>
      (COVERED_BY[id] ?? []).filter((coveredId) => present.has(coveredId)),
    ),
  );
  const shown = significant.filter((finding) => !coveredIds.has(finding.id));
  const relatedTo = (finding: Finding) =>
    significant.filter(
      (other) => coveredIds.has(other.id) && (COVERED_BY[finding.id] ?? []).includes(other.id),
    );
  const tally = (['critical', 'priority', 'review'] as const)
    .map((severity) => ({
      severity,
      count: shown.filter((finding) => finding.severity === severity).length,
    }))
    .filter(({ count }) => count > 0);
  const highRisk = assessment.level === 'high-risk';
  const dangers = assessment.interpretations.filter(
    (interpretation) => interpretation.status === 'danger',
  );

  return (
    <section
      id="section-assessment"
      className={`verdict verdict--${assessment.level}`}
      aria-labelledby="assessment-heading"
    >
      <div className="verdict__band">
        <SecurityPattern className="verdict__pattern" />
        <h2 id="assessment-heading" className="verdict__headline" data-testid="assessment-headline">
          {assessment.headline}
        </h2>
        <p className="verdict__advice" data-testid="assessment-advice">
          {assessment.advice}
        </p>
        {tally.length > 0 && (
          <ul className="verdict__tally" aria-label="Findings by severity">
            {tally.map(({ severity, count }) => (
              <li key={severity}>
                <span className={`swatch swatch--${TALLY_SWATCHES[severity]}`} aria-hidden="true" />
                {count} {SEVERITY_LABELS[severity].toLowerCase()}
              </li>
            ))}
          </ul>
        )}
      </div>
      {children !== undefined && <div className="verdict__map">{children}</div>}
      <div className="verdict__evidence">
        <p className="verdict__summary">{assessment.summary}</p>
        {dangers.length > 0 && !highRisk && (
          <p className="note note--caution">
            Scripts can run code in your PDF reader. Make sure you expected a document with scripts,
            and open it only in an up-to-date reader.
          </p>
        )}

        {assessment.visibilityLimits.length > 0 && (
          <div className="note">
            <h3>What this scan could not see</h3>
            <ul>
              {assessment.visibilityLimits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </div>
        )}

        <h3>
          Findings <span className="muted">({shown.length})</span>
        </h3>
        {shown.length === 0 ? (
          <p className="muted">No high-risk, priority or review findings.</p>
        ) : (
          <ol className="findings">
            {shown.map((finding) => (
              <FindingItem key={finding.id} finding={finding} related={relatedTo(finding)} />
            ))}
          </ol>
        )}

        {dangers.length > 0 && (
          <details className="disclosure">
            <summary>What each code-running keyword does here ({dangers.length})</summary>
            <ul className="disclosure__body" data-testid="danger-keywords">
              {dangers.map((interpretation) => (
                <li key={interpretation.name}>
                  <code>{interpretation.name}</code> {interpretation.text}
                </li>
              ))}
            </ul>
          </details>
        )}

        {context.length > 0 && (
          <details className="disclosure">
            <summary>Context that does not affect the result ({context.length})</summary>
            <ul className="disclosure__body findings findings--context">
              {context.map((finding) => (
                <li key={finding.id}>
                  <h4>{finding.title}</h4>
                  <p>{finding.detail}</p>
                </li>
              ))}
            </ul>
          </details>
        )}

        <details className="disclosure">
          <summary>How this assessment is calculated</summary>
          <div className="disclosure__body">
            <p>
              The assessment applies fixed, documented rules (version {assessment.rulesVersion}) to
              the counts and to the deep analysis. It is not a machine-learning model and not a
              probability of maliciousness.
            </p>
            {RULE_GROUPS.map(([title, rules]) => (
              <div key={title}>
                <h4>{title}</h4>
                <ul>
                  {rules.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>

        <p className="muted small">{assessment.disclaimer}</p>
      </div>
    </section>
  );
}
