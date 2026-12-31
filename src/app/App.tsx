import { useEffect, useRef, useState } from 'react';
import { describeBatch, isPending } from '../components/batch/batchOrder';
import { BatchResults } from '../components/batch/BatchResults';
import { SecurityPattern } from '../components/brand/SecurityPattern';
import { AppFooter } from '../components/layout/AppFooter';
import { AppHeader } from '../components/layout/AppHeader';
import { GuideLinks } from '../components/landing/GuideLinks';
import { HeroScan } from '../components/landing/HeroScan';
import { WhatItFinds } from '../components/landing/WhatItFinds';
import { Limitations } from '../components/layout/Limitations';
import { PrivacyNotice } from '../components/layout/PrivacyNotice';
import { LEVEL_LABELS } from '../components/results/labels';
import { ScanResults } from '../components/results/ScanResults';
import { ScanError } from '../components/scanner/ScanError';
import { ScanProgress } from '../components/scanner/ScanProgress';
import { ForceScanPrompt } from '../components/upload/ForceScanPrompt';
import { PdfDropzone } from '../components/upload/PdfDropzone';
import { SampleFiles } from '../components/upload/SampleFiles';
import { UploadValidationMessage } from '../components/upload/UploadValidationMessage';
import { APP_CONFIG } from '../config/appConfig';
import { useBatchAnalysis, type BatchItem } from '../features/pdf-analysis/hooks/useBatchAnalysis';
import { usePdfAnalysis, type AnalysisState } from '../features/pdf-analysis/hooks/usePdfAnalysis';
import type { DownloadOutcome } from '../features/pdf-analysis/reports/exportJsonReport';
import {
  createPdfScanClient,
  type PdfScanClient,
} from '../features/pdf-analysis/worker/pdfScanClient';
import './app.css';

export interface AppProps {
  /** Creates the scan client; tests supply one backed by an in-process worker. */
  readonly createScanClient?: () => PdfScanClient;
  readonly download?: (json: string, fileName: string) => DownloadOutcome;
}

function announcementFor(state: AnalysisState): string {
  switch (state.status) {
    case 'idle':
      return '';
    case 'validating':
      return 'Checking the selected file.';
    case 'invalid':
      return 'The file cannot be scanned.';
    case 'confirm-force':
      return 'The file has no PDF signature. Confirm to scan it anyway.';
    case 'scanning':
      return 'Scanning the file.';
    case 'complete':
      return `Scan complete: ${LEVEL_LABELS[state.analysis.assessment.level]}. ${state.analysis.assessment.advice}`;
    case 'error':
      return state.error.message;
  }
}

const BASE_TITLE = 'Check a PDF for malware without uploading it · PDF Signal';

function titleFor(state: AnalysisState): string {
  switch (state.status) {
    case 'idle':
      return BASE_TITLE;
    case 'validating':
    case 'scanning':
      return 'Scanning… · PDF Signal';
    case 'invalid':
      return 'File cannot be scanned · PDF Signal';
    case 'confirm-force':
      return 'Not a PDF? · PDF Signal';
    case 'error':
      return 'Scan did not finish · PDF Signal';
    case 'complete':
      return `${LEVEL_LABELS[state.analysis.assessment.level]} · ${state.analysis.file.name} · PDF Signal`;
  }
}

/** Element that should receive focus when the app enters each state. */
const FOCUS_TARGETS: Partial<Record<AnalysisState['status'], string>> = {
  invalid: 'validation-heading',
  'confirm-force': 'force-heading',
  validating: 'progress-heading',
  scanning: 'progress-heading',
  error: 'scan-error-heading',
};

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') === true;
}

/**
 * Accepts files dropped anywhere on the page (when no scan is running) and always stops the
 * browser from navigating to a dropped PDF and opening it in its own viewer. Returns whether a
 * file is currently being dragged over the page.
 */
function useWindowFileDrop(enabled: boolean, onFiles: (files: readonly File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ enabled, onFiles });
  useEffect(() => {
    latest.current = { enabled, onFiles };
  });

  useEffect(() => {
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (carriesFiles(event)) {
        depth++;
        setDragging(true);
      }
    };
    const onLeave = (event: DragEvent) => {
      if (carriesFiles(event)) {
        depth = Math.max(0, depth - 1);
        if (depth === 0) {
          setDragging(false);
        }
      }
    };
    const onOver = (event: DragEvent) => {
      if (carriesFiles(event)) {
        event.preventDefault();
      }
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) {
        return;
      }
      // The drop zone handles drops on itself and marks them as handled.
      const handled = event.defaultPrevented;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!handled && latest.current.enabled && files.length > 0) {
        latest.current.onFiles(files);
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
  return dragging;
}

function batchAnnouncement(items: readonly BatchItem[]): string {
  return items.some(isPending)
    ? `Checking ${items.length} files.`
    : `All files checked: ${describeBatch(items)}.`;
}

function batchTitle(items: readonly BatchItem[]): string {
  const finished = items.filter((item) => !isPending(item)).length;
  return finished === items.length
    ? `${items.length} files checked · PDF Signal`
    : `${finished} of ${items.length} files checked · PDF Signal`;
}

/** A worker is kept ready, so a scan does not wait for the engine to load. */
function createReadyScanClient(): PdfScanClient {
  return createPdfScanClient({ keepSpareWorker: true });
}

export function App({ createScanClient = createReadyScanClient, download }: AppProps) {
  const [client] = useState(createScanClient);
  const { state, selectFile, confirmForceScan, cancel, retry, reset } = usePdfAnalysis(client);
  const batch = useBatchAnalysis(client);
  const [openId, setOpenId] = useState<number | null>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const batchHeadingRef = useRef<HTMLHeadingElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement>(null);
  const previousView = useRef('idle');

  const inBatch = batch.items.length > 0;
  const openItem = batch.items.find((item) => item.id === openId);
  const opened = openItem?.outcome.status === 'done' ? openItem.outcome.analysis : null;
  const busy = !inBatch && (state.status === 'validating' || state.status === 'scanning');
  const showUpload = !inBatch && (state.status === 'idle' || state.status === 'invalid');

  useEffect(() => {
    client.warmUp?.();
  }, [client]);

  const selectFiles = (files: readonly File[]) => {
    const [file] = files;
    if (inBatch || files.length > 1) {
      reset();
      setOpenId(null);
      batch.add(files);
    } else if (file !== undefined) {
      selectFile(file);
    }
  };
  const startOver = () => {
    batch.clear();
    reset();
  };
  const dragging = useWindowFileDrop(!busy, selectFiles);

  // Move focus to the heading of each new view, so keyboard and screen-reader users are never
  // left on <body> when the element they used disappears.
  const view = inBatch ? (opened === null ? 'batch' : `file ${openId ?? ''}`) : state.status;
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = view;
    if (view === previous) {
      return;
    }
    if (view === 'batch') {
      // Coming back from a file, continue at that file.
      const row = /^file (\d+)$/.exec(previous)?.[1];
      const button = row === undefined ? null : document.getElementById(`batch-item-${row}`);
      (button ?? batchHeadingRef.current)?.focus();
    } else if (view === 'complete' || view.startsWith('file ')) {
      resultsHeadingRef.current?.focus();
      window.scrollTo(0, 0);
    } else if (view === 'idle') {
      pickerButtonRef.current?.focus();
    } else {
      const target = FOCUS_TARGETS[view as AnalysisState['status']];
      if (target !== undefined) {
        document.getElementById(target)?.focus();
      }
    }
  }, [view]);

  const title =
    opened !== null
      ? `${LEVEL_LABELS[opened.assessment.level]} · ${opened.file.name} · PDF Signal`
      : inBatch
        ? batchTitle(batch.items)
        : titleFor(state);
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <AppHeader onBrand={showUpload} />
      <main id="main" className="app-main" tabIndex={-1}>
        <div className="visually-hidden" role="status" aria-live="polite" data-testid="announcer">
          {inBatch ? batchAnnouncement(batch.items) : announcementFor(state)}
        </div>

        {showUpload && (
          <>
            <div className="landing">
              <SecurityPattern className="security-pattern--fade" />
              <section className="landing__intro" aria-labelledby="hero-title">
                <h1 id="hero-title" className="landing__title">
                  {APP_CONFIG.tagline}
                </h1>
                <p className="landing__lead">
                  PDF Signal checks a PDF for signs of malware, such as scripts, automatic actions,
                  launch commands and hidden attachments, and tells you in plain words what it
                  found. The file is never uploaded, opened or displayed.
                </p>
                {state.status === 'invalid' && (
                  <UploadValidationMessage issues={state.issues} fileName={state.file.name} />
                )}
                <PdfDropzone
                  onFilesSelected={selectFiles}
                  maxFileSizeBytes={APP_CONFIG.maxFileSizeBytes}
                  pickerButtonRef={pickerButtonRef}
                  highlighted={dragging}
                />
              </section>
              <HeroScan />
            </div>
            <SampleFiles onFileSelected={selectFile} />
            <WhatItFinds />
            <GuideLinks />
            <div className="about">
              <SecurityPattern className="security-pattern--fade" />
              <PrivacyNotice />
              <Limitations />
            </div>
          </>
        )}

        {!inBatch && state.status === 'validating' && (
          <ScanProgress
            fileName={state.file.name}
            sizeBytes={state.file.sizeBytes}
            progress={null}
            forced={false}
          />
        )}
        {!inBatch && state.status === 'confirm-force' && (
          <ForceScanPrompt
            fileName={state.file.name}
            issues={state.issues}
            onConfirm={confirmForceScan}
            onCancel={reset}
          />
        )}
        {!inBatch && state.status === 'scanning' && (
          <ScanProgress
            fileName={state.file.name}
            sizeBytes={state.file.sizeBytes}
            progress={state.progress}
            forced={state.force}
            onCancel={cancel}
          />
        )}
        {!inBatch && state.status === 'error' && (
          <ScanError
            fileName={state.file.name}
            error={state.error}
            onRetry={retry}
            onReset={reset}
          />
        )}
        {!inBatch && state.status === 'complete' && (
          <ScanResults
            analysis={state.analysis}
            issues={state.issues}
            onReset={reset}
            headingRef={resultsHeadingRef}
            {...(download === undefined ? {} : { download })}
          />
        )}

        {inBatch && opened === null && (
          <BatchResults
            items={batch.items}
            omitted={batch.omitted}
            onOpen={setOpenId}
            onScanAgain={batch.scanAgain}
            onAdd={batch.add}
            onClear={startOver}
            headingRef={batchHeadingRef}
            {...(download === undefined ? {} : { download })}
          />
        )}
        {opened !== null && (
          <ScanResults
            key={openId}
            analysis={opened}
            issues={openItem?.issues ?? []}
            onReset={() => {
              setOpenId(null);
            }}
            resetLabel="Back to all files"
            headingRef={resultsHeadingRef}
            {...(download === undefined ? {} : { download })}
          />
        )}
      </main>
      <AppFooter />
      {dragging && !showUpload && !busy && (
        <div className="drop-overlay" aria-hidden="true" data-testid="drop-overlay">
          <p className="drop-overlay__panel">
            {inBatch ? 'Drop to add to these files' : 'Drop to scan'}
          </p>
        </div>
      )}
    </>
  );
}
