import type { DeepScanResult, FileMap, ScanResult } from '../types/analysis';
import { deepScanPdf, type DeepScanLimits } from './deepScan';
import { FileMapBuilder } from './fileMap';
import { prepareScan, type ScanOptions } from './scanPdf';

export interface AnalyzeOptions extends Omit<ScanOptions, 'sha256' | 'observer'> {
  /** The SHA-256 of the file, or a promise for it, so it can be computed during the scan. */
  readonly sha256?: string | null | Promise<string | null>;
  /** Receives an overview of the file's layout. Not called when the keyword scan is skipped. */
  readonly onFileMap?: (map: FileMap) => void;
  /** Run the deep analysis after the PDFiD-compatible scan. Defaults to true. */
  readonly deep?: boolean;
  readonly deepLimits?: Partial<DeepScanLimits>;
  readonly onDeepProgress?: (fraction: number) => void;
}

const FAILED_DEEP_SCAN: DeepScanResult = {
  status: 'failed',
  limitReached: false,
  durationMs: 0,
  objectsIndexed: 0,
  objectStreams: 0,
  streamsDecoded: 0,
  decodedBytes: 0,
  decodeFailures: 0,
  encrypted: false,
  objectStreamsIncomplete: 0,
  decompressionBombs: 0,
  hiddenKeywords: [],
  structuralNames: {},
  actions: [],
  unresolvedReferences: 0,
  launchTargets: { executable: 0, other: 0 },
  attachments: { total: 0, executable: 0, archive: 0, macroDocument: 0 },
  targets: { networkShare: 0, automaticNetworkShare: 0, scriptUri: 0 },
  scripts: { found: 0, analyzed: 0, undecodable: 0, bytesAnalyzed: 0, xfaScripts: 0 },
  scriptPatterns: [],
  notes: ['The deep analysis stopped unexpectedly; only the keyword scan is available.'],
};

/**
 * Encryption is decided by the deep analysis from the trailer, not from PDFiD's /Encrypt
 * count: that token can appear anywhere (even in a string) and must not switch analysis off.
 */
async function deepScanSafely(bytes: Uint8Array, options: AnalyzeOptions): Promise<DeepScanResult> {
  try {
    return await deepScanPdf(bytes, {
      ...(options.deepLimits === undefined ? {} : { limits: options.deepLimits }),
      ...(options.onDeepProgress === undefined ? {} : { onProgress: options.onDeepProgress }),
    });
  } catch {
    return FAILED_DEEP_SCAN;
  }
}

/**
 * Full analysis: the PDFiD-compatible keyword scan (unchanged, so its counts stay comparable
 * with pdfid.py) followed by PDF Signal's deep analysis of objects, actions and scripts.
 */
export async function analyzePdf(
  bytes: Uint8Array,
  options: AnalyzeOptions = {},
): Promise<ScanResult> {
  const map = options.onFileMap === undefined ? null : new FileMapBuilder(bytes);
  const prepared = prepareScan(bytes, map === null ? options : { ...options, observer: map });
  const deep =
    prepared.keywordScanPerformed && options.deep !== false
      ? await deepScanSafely(bytes, options)
      : null;
  const scan = prepared.finish((await options.sha256) ?? null);
  if (map !== null && prepared.keywordScanPerformed) {
    const contentEnd = bytes.length - (scan.eof?.bytesAfterLastEof ?? 0);
    options.onFileMap?.(map.build(scan.header.offset ?? 0, contentEnd));
  }
  return { ...scan, deep };
}
