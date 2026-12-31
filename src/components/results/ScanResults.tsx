import { useEffect, useRef, type Ref } from 'react';
import type { AnalysisResult } from '../../features/pdf-analysis/hooks/usePdfAnalysis';
import type { DownloadOutcome } from '../../features/pdf-analysis/reports/exportJsonReport';
import type { ValidationIssue } from '../../features/pdf-analysis/validation/validatePdfFile';
import { formatBytes } from '../../features/pdf-analysis/validation/validatePdfFile';
import { UploadValidationMessage } from '../upload/UploadValidationMessage';
import { DeepAnalysis } from './DeepAnalysis';
import { DocumentNames } from './DocumentNames';
import { FileMapPanel } from './FileMapPanel';
import { IndicatorDetails } from './IndicatorDetails';
import { KeywordResultsTable } from './KeywordResultsTable';
import { ReportActions } from './ReportActions';
import { ScanSummary } from './ScanSummary';
import { StructureDetails } from './StructureDetails';
import { useVisibleSection } from './useVisibleSection';
import { Verdict } from './Verdict';

interface ScanResultsProps {
  readonly analysis: AnalysisResult;
  readonly issues: readonly ValidationIssue[];
  readonly onReset: () => void;
  /** Label of the button that leaves this result. */
  readonly resetLabel?: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly download?: (json: string, fileName: string) => DownloadOutcome;
}

/** Everything about one scanned file: the verdict with its map, then the evidence in sections. */
export function ScanResults({
  analysis,
  issues,
  onReset,
  resetLabel = 'Scan another file',
  headingRef,
  download,
}: ScanResultsProps) {
  const { scan, assessment, file, fileMap } = analysis;
  const highRisk = assessment.level === 'high-risk';
  // The scan's own observations already report a missing signature, so it is not repeated here.
  const uploadNotes = issues.filter((issue) => issue.code !== 'signature-missing');
  const sections = [
    { id: 'section-assessment', label: 'Result', shown: true },
    { id: 'section-actions', label: 'Actions and scripts', shown: scan.deep !== null },
    { id: 'section-keywords', label: 'Keyword counts', shown: scan.keywordScanPerformed },
    { id: 'section-indicators', label: 'What the keywords mean', shown: scan.keywordScanPerformed },
    { id: 'section-structure', label: 'Structure and statistics', shown: true },
    { id: 'section-names', label: 'Names and dates', shown: scan.keywordScanPerformed },
    { id: 'section-summary', label: 'File details', shown: true },
    { id: 'section-report', label: 'Report', shown: true },
  ].filter((section) => section.shown);
  const visible = useVisibleSection(sections.map((section) => section.id));
  const navRef = useRef<HTMLUListElement>(null);
  // On narrow windows the list is one line that scrolls sideways; keep the current entry in view.
  useEffect(() => {
    const list = navRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current]');
    if (list && current) {
      list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
    }
  }, [visible]);
  const { header } = scan;

  return (
    <div className="results">
      <div className="results__intro">
        <div className="results__file">
          <h2 ref={headingRef} tabIndex={-1} className="results__title">
            <span className="results__label">Results for</span>{' '}
            <span className="breakable">{file.name}</span>
          </h2>
          <p className="results__meta">
            {formatBytes(scan.sizeBytes)}
            {header.versionRecognized && `, PDF ${header.version ?? ''}`}, checked in{' '}
            {Math.max(1, Math.round(scan.durationMs + (scan.deep?.durationMs ?? 0)))} ms
          </p>
        </div>
        <div className="button-row">
          <a className="button" href="#section-report">
            Go to report
          </a>
          <button type="button" className="button button--primary" onClick={onReset}>
            {resetLabel}
          </button>
        </div>
      </div>
      <UploadValidationMessage issues={uploadNotes} fileName={file.name} />
      <Verdict assessment={assessment}>
        {fileMap != null && fileMap.cells.length > 0 ? (
          <FileMapPanel
            map={fileMap}
            interpretations={assessment.interpretations}
            highRisk={highRisk}
          />
        ) : undefined}
      </Verdict>
      <div className="results__body">
        <nav className="section-nav" aria-label="Result sections">
          <ul ref={navRef}>
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  aria-current={visible === section.id ? 'location' : undefined}
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="results__sections">
          <DeepAnalysis deep={scan.deep} highRisk={highRisk} />
          {scan.keywordScanPerformed && (
            <>
              <KeywordResultsTable
                keywords={scan.keywords}
                interpretations={assessment.interpretations}
                showHidden={scan.deep !== null && scan.deep.objectStreams > 0}
                highRisk={highRisk}
              />
              <IndicatorDetails
                keywords={scan.keywords}
                interpretations={assessment.interpretations}
                highRisk={highRisk}
              />
            </>
          )}
          <StructureDetails scan={scan} />
          {scan.keywordScanPerformed && <DocumentNames scan={scan} />}
          <ScanSummary file={file} scan={scan} />
          <ReportActions
            analysis={analysis}
            onReset={onReset}
            resetLabel={resetLabel}
            {...(download === undefined ? {} : { download })}
          />
        </div>
      </div>
    </div>
  );
}
