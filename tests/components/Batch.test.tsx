import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { APP_CONFIG } from '../../src/config/appConfig';
import { assessIndicators } from '../../src/features/pdf-analysis/assessment/assessIndicators';
import { analyzePdf } from '../../src/features/pdf-analysis/engine/analyzePdf';
import {
  scanConcurrency,
  useBatchAnalysis,
} from '../../src/features/pdf-analysis/hooks/useBatchAnalysis';
import {
  buildJsonReport,
  DEFAULT_REPORT_OPTIONS,
} from '../../src/features/pdf-analysis/reports/exportJsonReport';
import { createPdfScanClient } from '../../src/features/pdf-analysis/worker/pdfScanClient';
import { bytes } from '../fixtures/createTestPdf';
import { getFixture } from '../fixtures/fixtureDefinitions';
import { InProcessWorker, inProcessClient, SilentWorker } from '../fixtures/inProcessWorker';

const pdf = (id: string, name = `${id}.pdf`) =>
  new File([getFixture(id).build()], name, { type: 'application/pdf' });

function setup(createScanClient = () => inProcessClient()) {
  const download = vi.fn<(json: string, fileName: string) => { ok: true }>(() => ({ ok: true }));
  render(<App createScanClient={createScanClient} download={download} />);
  const user = userEvent.setup({ applyAccept: false });
  const choose = (files: File[]) => user.upload(screen.getByTestId('file-input'), files);
  return { user, choose, download };
}

const rows = () =>
  within(screen.getByRole('region', { name: /files checked|Checking files/ }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

const mixed = () => [
  pdf('minimal'),
  new File([], 'empty.pdf'),
  pdf('javascript-open-action'),
  new File([bytes('plain text')], 'notes.pdf'),
];

describe('checking several files', () => {
  it('lists the most urgent file first and says what happened to every file', async () => {
    const { choose } = setup();
    await choose(mixed());
    const heading = await screen.findByRole('heading', { name: '4 files checked' });
    expect(heading).toHaveFocus();
    expect(rows().map((text) => /^\S+\.pdf/.exec(text)?.[0])).toEqual([
      'javascript-open-action.pdf',
      'notes.pdf',
      'empty.pdf',
      'minimal.pdf',
    ]);
    expect(rows()[0]).toContain('JavaScript runs automatically');
    expect(rows()[0]).toContain('High risk');
    expect(rows()[1]).toContain('The file has no PDF header.');
    expect(rows()[2]).toContain('The file is empty (0 bytes).');
    expect(rows()[3]).toContain('No indicators detected');
    const summary = '1 high risk, 1 no indicators detected, 2 not scanned.';
    expect(screen.getByText(summary)).toBeInTheDocument();
    expect(screen.getByTestId('announcer')).toHaveTextContent(`All files checked: ${summary}`);
    // The title follows in an effect, shortly after the heading.
    await waitFor(() => {
      expect(document.title).toBe('4 files checked · PDF Signal');
    });
  });

  it('opens the full result of a file and returns to its row', async () => {
    const { choose, user } = setup();
    await choose(mixed());
    await screen.findByRole('heading', { name: '4 files checked' });
    await user.click(screen.getByRole('button', { name: 'javascript-open-action.pdf' }));
    expect(screen.getByRole('heading', { name: /^Results for javascript-open/ })).toHaveFocus();
    expect(screen.getByTestId('assessment-headline')).toHaveTextContent(
      'High-risk indicators detected',
    );
    await user.click(screen.getAllByRole('button', { name: 'Back to all files' })[0]!);
    expect(screen.getByRole('button', { name: 'javascript-open-action.pdf' })).toHaveFocus();
  });

  it('scans a file without a PDF header on request', async () => {
    const { choose, user } = setup();
    await choose(mixed());
    await user.click(await screen.findByRole('button', { name: 'Scan anyway: notes.pdf' }));
    expect(await screen.findByRole('button', { name: 'notes.pdf' })).toBeInTheDocument();
    expect(rows().find((text) => text.startsWith('notes.pdf'))).toContain('Inconclusive');
  });

  it('adds files to the list and starts over', async () => {
    const { choose, user } = setup();
    await choose([pdf('minimal'), pdf('dates')]);
    await screen.findByRole('heading', { name: '2 files checked' });
    await choose([pdf('trailing-data')]);
    await screen.findByRole('heading', { name: '3 files checked' });
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByTestId('dropzone')).toBeInTheDocument();
    expect(screen.queryByText('minimal.pdf')).not.toBeInTheDocument();
  });

  it('saves one report that holds the same report as for each single file', async () => {
    const { choose, user, download } = setup();
    await choose(mixed());
    await screen.findByRole('heading', { name: '4 files checked' });
    await user.click(screen.getByRole('button', { name: 'Save combined report' }));
    const [json, fileName] = download.mock.calls[0]!;
    expect(fileName).toMatch(/^pdf-signal-report-4-files-\d{8}-\d{6}\.json$/);
    expect(screen.getByTestId('batch-status')).toHaveTextContent(`Report saved as ${fileName}.`);
    const report = JSON.parse(json) as {
      generatedAt: string;
      files: { file: { name: string; sha256: string }; scan?: unknown }[];
      notScanned: unknown;
    };
    expect(report.files.map(({ file }) => file.name)).toEqual([
      'javascript-open-action.pdf',
      'minimal.pdf',
    ]);
    expect(report.notScanned).toEqual([
      { name: 'notes.pdf', reason: 'The file has no PDF header.' },
      { name: 'empty.pdf', reason: 'The file is empty (0 bytes).' },
    ]);

    const scan = await analyzePdf(getFixture('minimal').build(), {
      sha256: report.files[1]!.file.sha256,
    });
    const single = buildJsonReport(
      { scan, assessment: assessIndicators(scan), fileName: 'minimal.pdf' },
      DEFAULT_REPORT_OPTIONS,
      new Date(report.generatedAt),
    );
    const withoutTimes = (value: unknown) =>
      JSON.stringify(value, (key, item: unknown) =>
        /duration|scannedAt/i.test(key) ? undefined : item,
      );
    expect(withoutTimes(report.files[1])).toBe(withoutTimes(single));
  });

  it('keeps going when one scan crashes, and can repeat it', async () => {
    let created = 0;
    const { choose, user } = setup(() =>
      createPdfScanClient({
        createWorker: () => {
          if (++created > 1) {
            return new InProcessWorker();
          }
          const worker = new SilentWorker();
          setTimeout(() => {
            worker.fail();
          }, 20);
          return worker;
        },
      }),
    );
    await choose([pdf('minimal'), pdf('dates')]);
    await screen.findByRole('heading', { name: '2 files checked' });
    expect(screen.getByText('The scanner stopped unexpectedly.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Try again: / }));
    expect(await screen.findByText('2 no indicators detected.')).toBeInTheDocument();
  });
});

describe('useBatchAnalysis', () => {
  it('uses at most four workers and leaves one processor free', () => {
    expect([undefined, 1, 2, 4, 16].map(scanConcurrency)).toEqual([1, 1, 1, 3, 4]);
  });

  it('never runs more scans at once than allowed', async () => {
    let active = 0;
    let most = 0;
    const inner = inProcessClient();
    const client = {
      scan: async (...args: Parameters<typeof inner.scan>) => {
        most = Math.max(most, ++active);
        try {
          return await inner.scan(...args);
        } finally {
          active--;
        }
      },
    };
    const { result } = renderHook(() => useBatchAnalysis(client, 2));
    act(() => {
      result.current.add(Array.from({ length: 7 }, (_, index) => pdf('minimal', `${index}.pdf`)));
    });
    await waitFor(() => {
      expect(result.current.items.every(({ outcome }) => outcome.status === 'done')).toBe(true);
    });
    expect(result.current.items).toHaveLength(7);
    expect(most).toBe(2);
  });

  it('stops the running scans when cleared and ignores their results', async () => {
    const workers: SilentWorker[] = [];
    const client = createPdfScanClient({
      createWorker: () => {
        const worker = new SilentWorker();
        workers.push(worker);
        return worker;
      },
    });
    const { result } = renderHook(() => useBatchAnalysis(client, 2));
    act(() => {
      result.current.add([pdf('minimal'), pdf('minimal'), pdf('minimal')]);
    });
    await waitFor(() => {
      expect(workers).toHaveLength(2);
    });
    act(() => {
      result.current.clear();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true]);
    expect(result.current.items).toEqual([]);
  });

  it('reports files beyond the limit instead of dropping them silently', () => {
    const client = createPdfScanClient({ createWorker: () => new SilentWorker() });
    const { result } = renderHook(() => useBatchAnalysis(client, 1));
    act(() => {
      result.current.add(
        Array.from({ length: APP_CONFIG.maxBatchFiles + 3 }, () => new File([], 'a.pdf')),
      );
    });
    expect(result.current.items).toHaveLength(APP_CONFIG.maxBatchFiles);
    expect(result.current.omitted).toBe(3);
  });
});
