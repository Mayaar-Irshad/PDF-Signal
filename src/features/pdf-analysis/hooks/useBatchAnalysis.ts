import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_CONFIG } from '../../../config/appConfig';
import { assessIndicators } from '../assessment/assessIndicators';
import type { FileMap } from '../types/analysis';
import {
  sanitizeFileName,
  validatePdfFile,
  type ValidationIssue,
} from '../validation/validatePdfFile';
import { ScanClientError, type PdfScanClient } from '../worker/pdfScanClient';
import type { AnalysisResult, SelectedFileInfo } from './usePdfAnalysis';

/**
 * `waiting` and `scanning` files are still in progress. `needs-force` files have no PDF header
 * and wait for a decision. `blocked` files cannot be scanned at all (empty or too large).
 */
export type BatchOutcome =
  | { readonly status: 'waiting' | 'scanning' | 'needs-force' }
  | { readonly status: 'blocked' | 'failed'; readonly message: string }
  | { readonly status: 'done'; readonly analysis: AnalysisResult };

export interface BatchItem {
  readonly id: number;
  readonly file: SelectedFileInfo;
  readonly issues: readonly ValidationIssue[];
  readonly outcome: BatchOutcome;
}

export interface BatchControls {
  readonly items: readonly BatchItem[];
  /** Files left out because the batch was full. */
  readonly omitted: number;
  /** Adds files to the batch and starts scanning them. */
  readonly add: (files: readonly File[]) => void;
  /** Scans a file without a PDF header, or repeats a failed scan. */
  readonly scanAgain: (id: number) => void;
  /** Stops all scans and forgets every file. */
  readonly clear: () => void;
}

/** Workers that scan at the same time; one processor is left for the interface. */
export function scanConcurrency(processors: number | undefined): number {
  return Math.min(APP_CONFIG.maxParallelScans, Math.max(1, (processors ?? 2) - 1));
}

interface Job {
  readonly id: number;
  readonly file: File;
  readonly info: SelectedFileInfo;
  readonly force: boolean;
}

/**
 * Scans many files, a few at a time, each in its own worker. File objects are kept only while
 * they may still be needed; the results hold no file content.
 */
export function useBatchAnalysis(
  client: PdfScanClient,
  concurrency = scanConcurrency(globalThis.navigator.hardwareConcurrency),
): BatchControls {
  const [items, setItems] = useState<readonly BatchItem[]>([]);
  const [omitted, setOmitted] = useState(0);
  const nextId = useRef(1);
  const count = useRef(0);
  const running = useRef(0);
  const queue = useRef<Job[]>([]);
  /** Files that can be scanned again. */
  const kept = useRef(new Map<number, Job>());
  const controller = useRef(new AbortController());

  const pump = useCallback(() => {
    const { signal } = controller.current;
    const update = (id: number, change: Partial<BatchItem>) => {
      if (!signal.aborted) {
        setItems((previous) =>
          previous.map((item) => (item.id === id ? { ...item, ...change } : item)),
        );
      }
    };

    const process = async (job: Job): Promise<void> => {
      const { id, file, info, force } = job;
      update(id, { outcome: { status: 'scanning' } });
      if (!force) {
        const validation = await validatePdfFile(file);
        const { issues } = validation;
        const error = issues.find((issue) => issue.severity === 'error');
        if (!validation.canScan) {
          const message = error?.message ?? 'This file cannot be scanned.';
          update(id, { issues, outcome: { status: 'blocked', message } });
          return;
        }
        if (validation.requiresForce) {
          kept.current.set(id, { ...job, force: true });
          update(id, { issues, outcome: { status: 'needs-force' } });
          return;
        }
        update(id, { issues });
      }
      try {
        let fileMap: FileMap | null = null;
        const scan = await client.scan(
          file,
          { force },
          {
            signal,
            onFileMap: (map) => {
              fileMap = map;
            },
          },
        );
        const analysis = { file: info, scan, assessment: assessIndicators(scan), fileMap };
        update(id, { outcome: { status: 'done', analysis } });
      } catch (error) {
        kept.current.set(id, job);
        const message =
          error instanceof ScanClientError ? error.message : 'The scanner stopped unexpectedly.';
        update(id, { outcome: { status: 'failed', message } });
      }
    };

    const startNext = () => {
      while (!signal.aborted && running.current < concurrency) {
        const job = queue.current.shift();
        if (job === undefined) {
          return;
        }
        running.current++;
        void process(job).finally(() => {
          // After `clear`, the counter belongs to the next batch.
          if (!signal.aborted) {
            running.current--;
            startNext();
          }
        });
      }
    };
    startNext();
  }, [client, concurrency]);

  const add = useCallback(
    (files: readonly File[]) => {
      const accepted = files.slice(0, Math.max(0, APP_CONFIG.maxBatchFiles - count.current));
      count.current += accepted.length;
      setOmitted((previous) => previous + files.length - accepted.length);
      const jobs = accepted.map((file): Job => ({
        id: nextId.current++,
        file,
        info: { name: sanitizeFileName(file.name), sizeBytes: file.size },
        force: false,
      }));
      setItems((previous) => [
        ...previous,
        ...jobs.map(({ id, info }) => ({
          id,
          file: info,
          issues: [],
          outcome: { status: 'waiting' as const },
        })),
      ]);
      queue.current.push(...jobs);
      pump();
    },
    [pump],
  );

  const scanAgain = useCallback(
    (id: number) => {
      const job = kept.current.get(id);
      if (job === undefined) {
        return;
      }
      kept.current.delete(id);
      queue.current.push(job);
      pump();
    },
    [pump],
  );

  const stop = useCallback(() => {
    controller.current.abort();
    controller.current = new AbortController();
    queue.current = [];
    kept.current.clear();
    running.current = 0;
    count.current = 0;
  }, []);

  const clear = useCallback(() => {
    stop();
    setItems([]);
    setOmitted(0);
  }, [stop]);

  useEffect(() => stop, [stop]);

  return { items, omitted, add, scanAgain, clear };
}
