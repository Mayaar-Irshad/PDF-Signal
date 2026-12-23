import { useState, type Ref } from 'react';
import { APP_CONFIG } from '../../config/appConfig';
import type { BatchItem } from '../../features/pdf-analysis/hooks/useBatchAnalysis';
import {
  buildBatchReport,
  createReportFileName,
  DEFAULT_REPORT_OPTIONS,
  downloadJsonReport,
  serializeReport,
  type DownloadOutcome,
} from '../../features/pdf-analysis/reports/exportJsonReport';
import { formatBytes } from '../../features/pdf-analysis/validation/validatePdfFile';
import { FileMapView } from '../results/FileMapView';
import { LEVEL_LABELS } from '../results/labels';
import { FilePicker } from '../upload/FilePicker';
import { LevelBar } from './LevelBar';
import { describeBatch, isPending, reasonFor, sortByUrgency } from './batchOrder';

function BatchRow({
  item,
  onOpen,
  onScanAgain,
}: {
  readonly item: BatchItem;
  readonly onOpen: (id: number) => void;
  readonly onScanAgain: (id: number) => void;
}) {
  const { outcome, file, id } = item;
  const size = <span className="muted nowrap">{formatBytes(file.sizeBytes)}</span>;
  if (outcome.status !== 'done') {
    const pending = isPending(item);
    return (
      <li className="batch-row">
        <span className="batch-row__thumbnail" aria-hidden="true" />
        <span className="batch-row__file">
          <span className="breakable">{file.name}</span> {size}
        </span>
        <span className="batch-row__detail">
          {pending ? (outcome.status === 'scanning' ? 'Scanning…' : 'Waiting…') : reasonFor(item)}
        </span>
        <span className="batch-row__level">
          {(outcome.status === 'needs-force' || outcome.status === 'failed') && (
            <button
              type="button"
              className="button button--small"
              aria-label={`${outcome.status === 'failed' ? 'Try again' : 'Scan anyway'}: ${file.name}`}
              onClick={() => {
                onScanAgain(id);
              }}
            >
              {outcome.status === 'failed' ? 'Try again' : 'Scan anyway'}
            </button>
          )}
        </span>
      </li>
    );
  }

  const { assessment, fileMap } = outcome.analysis;
  const [first, ...others] = assessment.findings.filter(
    (finding) => finding.severity !== 'informational',
  );
  return (
    <li className="batch-row">
      <span className="batch-row__thumbnail" aria-hidden="true">
        {fileMap != null && (
          <FileMapView
            map={fileMap}
            interpretations={assessment.interpretations}
            highRisk={assessment.level === 'high-risk'}
          />
        )}
      </span>
      <span className="batch-row__file">
        <button
          type="button"
          id={`batch-item-${id}`}
          className="batch-row__open breakable"
          onClick={() => {
            onOpen(id);
          }}
        >
          {file.name}
        </button>{' '}
        {size}
      </span>
      <span className="batch-row__detail">
        {first === undefined
          ? 'Nothing PDF Signal checks for was found.'
          : `${first.title}${others.length === 0 ? '' : `, and ${others.length} more`}`}
      </span>
      <span className="batch-row__level">
        <span className={`level level--${assessment.level}`}>{LEVEL_LABELS[assessment.level]}</span>
      </span>
    </li>
  );
}

interface BatchResultsProps {
  readonly items: readonly BatchItem[];
  readonly omitted: number;
  readonly onOpen: (id: number) => void;
  readonly onScanAgain: (id: number) => void;
  readonly onAdd: (files: readonly File[]) => void;
  readonly onClear: () => void;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly download?: (json: string, fileName: string) => DownloadOutcome;
  readonly now?: () => Date;
}

/** All files of a batch, the most urgent first, each with its map and its main finding. */
export function BatchResults({
  items,
  omitted,
  onOpen,
  onScanAgain,
  onAdd,
  onClear,
  headingRef,
  download = downloadJsonReport,
  now = () => new Date(),
}: BatchResultsProps) {
  const [status, setStatus] = useState('');
  const finished = items.filter((item) => !isPending(item)).length;
  const complete = finished === items.length;
  const sorted = sortByUrgency(items);

  const saveReport = () => {
    const generatedAt = now();
    try {
      const report = buildBatchReport(
        sorted.flatMap(({ file, outcome }) =>
          outcome.status === 'done'
            ? [
                {
                  scan: outcome.analysis.scan,
                  assessment: outcome.analysis.assessment,
                  fileName: file.name,
                },
              ]
            : [],
        ),
        sorted
          .filter((item) => item.outcome.status !== 'done')
          .map((item) => ({ fileName: item.file.name, reason: reasonFor(item) })),
        DEFAULT_REPORT_OPTIONS,
        generatedAt,
      );
      const fileName = createReportFileName(`${items.length}-files`, generatedAt, true);
      const outcome = download(serializeReport(report), fileName);
      setStatus(outcome.ok ? `Report saved as ${fileName}.` : outcome.message);
    } catch {
      setStatus('The report could not be created.');
    }
  };

  return (
    <section className="batch" aria-labelledby="batch-heading">
      <div className="results__intro">
        <h2 id="batch-heading" ref={headingRef} tabIndex={-1} className="results__title">
          {complete
            ? `${items.length} files checked`
            : `Checking files: ${finished} of ${items.length} done`}
        </h2>
        <div className="button-row">
          <button
            type="button"
            className="button button--primary"
            disabled={!complete}
            onClick={saveReport}
          >
            Save combined report
          </button>
          <FilePicker onFilesSelected={onAdd} label="Add files" primary={false} />
          <button type="button" className="button" onClick={onClear}>
            Start over
          </button>
        </div>
      </div>
      {!complete && (
        <progress
          className="progress"
          aria-label="Files checked"
          max={items.length}
          value={finished}
        />
      )}
      {complete && (
        <div className="batch__overview">
          <LevelBar items={items} />
          <p className="batch__summary">{describeBatch(items)}.</p>
        </div>
      )}
      {omitted > 0 && (
        <p className="note">
          A batch holds {APP_CONFIG.maxBatchFiles} files, so {omitted} were left out. Start over to
          scan them.
        </p>
      )}
      <p className="report-status" role="status" data-testid="batch-status">
        {status}
      </p>
      <ol className="batch__list">
        {sorted.map((item) => (
          <BatchRow key={item.id} item={item} onOpen={onOpen} onScanAgain={onScanAgain} />
        ))}
      </ol>
    </section>
  );
}
