import type { Ref } from 'react';
import type { AnalysisResult } from '../../features/pdf-analysis/hooks/usePdfAnalysis';
import type { DownloadOutcome } from '../../features/pdf-analysis/reports/exportJsonReport';
import type { ValidationIssue } from '../../features/pdf-analysis/validation/validatePdfFile';
import { UploadValidationMessage } from '../upload/UploadValidationMessage';
import { DeepAnalysis } from './DeepAnalysis';
import { DocumentNames } from './DocumentNames';
import { FileMapPanel } from './FileMapPanel';
import { IndicatorDetails } from './IndicatorDetails';
import { KeywordResultsTable } from './KeywordResultsTable';
import { ReportActions } from './ReportActions';
import { ScanSummary } from './ScanSummary';
import { StructureDetails } from './StructureDetails';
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

  return (
    <div className="results">
      <div className="results__intro">
        <h2 ref={headingRef} tabIndex={-1} className="results__title">
          Results for <span className="breakable">{file.name}</span>
        </h2>
        <button type="button" className="button" onClick={onReset}>
          {resetLabel}
        </button>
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
          <ul>
            {sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.label}</a>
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
