import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { assessIndicators } from '../../src/features/pdf-analysis/assessment/assessIndicators';
import { analyzePdf } from '../../src/features/pdf-analysis/engine/analyzePdf';
import type { DeepScanLimits } from '../../src/features/pdf-analysis/engine/deepScan';
import { inflateTolerant } from '../../src/features/pdf-analysis/engine/inflate';
import {
  inflateBounded,
  undoPredictor,
} from '../../src/features/pdf-analysis/engine/streamFilters';
import { isScanResult } from '../../src/features/pdf-analysis/worker/protocol';
import { bytes, compress, type BytePart } from '../fixtures/createTestPdf';
import { pseudoRandomBytes } from '../fixtures/fixtureDefinitions';

/**
 * Regression tests for the December 2026 review: PDFs that crashed the scan, and PDFs whose
 * auto-running script was reported as "No configured suspicious indicators detected".
 */

const SCRIPT = '<< /S /JavaScript /JS (app.alert\\(1\\)) >>';
const CATALOG = '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>';
const PLAIN_CATALOG = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
const PAGES = '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
const TRAILER = 'trailer\n<< /Root 1 0 R >>\n';

const file = (parts: readonly BytePart[], trailer = TRAILER) =>
  bytes('%PDF-1.7\n', ...parts, trailer, 'startxref\n0\n%%EOF\n');
const object = (number: number, body: string) => `${number} 0 obj\n${body}\nendobj\n`;
const stream = (number: number, entries: string, data: Uint8Array) =>
  bytes(
    `${number} 0 obj\n<< ${entries} /Length ${data.length} >>\nstream\n`,
    data,
    '\nendstream\nendobj\n',
  );

const HEADER = `1 0 5 ${CATALOG.length + 1} `;
const STORED = `${HEADER}${CATALOG} ${SCRIPT}`;
const LAYOUT = `/N 2 /First ${HEADER.length}`;
const HIDDEN = stream(9, `/Type /ObjStm ${LAYOUT} /Filter /FlateDecode`, compress(STORED));

async function scan(pdf: Uint8Array, limits: Partial<DeepScanLimits> = {}) {
  const result = await analyzePdf(pdf, { sha256: null, deepLimits: limits });
  // What the worker does with a result: clone it, then validate it on the other side.
  expect(isScanResult(structuredClone(result))).toBe(true);
  const assessment = assessIndicators(result);
  return { deep: result.deep, assessment, ids: assessment.findings.map((finding) => finding.id) };
}

describe('names that match built-in object properties', () => {
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'survives /%s as an action type, event and filter',
    async (name) => {
      const { deep } = await scan(
        file([
          object(1, `<< /Type /Catalog /OpenAction 5 0 R /AA << /${name} 5 0 R >> >>`),
          object(5, `<< /S /${name} >>`),
          stream(9, `/Type /ObjStm ${LAYOUT} /Filter /${name}`, bytes('x')),
        ]),
      );
      expect(deep?.actions.map((action) => action.action)).toEqual(['Other', 'Other']);
    },
  );
});

describe('auto-running scripts that were reported as clean', () => {
  const pngRows = () => {
    const columns = 16;
    const data = bytes(STORED.padEnd(Math.ceil(STORED.length / columns) * columns));
    const rows: BytePart[] = [];
    for (let start = 0; start < data.length; start += columns) {
      const row = data.subarray(start, start + columns);
      const above = start === 0 ? new Uint8Array(columns) : data.subarray(start - columns, start);
      rows.push(
        [2],
        row.map((byte, index) => byte - (above[index] ?? 0)),
      );
    }
    return compress(...rows);
  };

  const cases: readonly [string, Uint8Array][] = [
    [
      'comments inside object headers',
      file([PAGES, `1 0 %x\nobj ${CATALOG} endobj\n5 % 7\r\n0 %x\n%y\nobj ${SCRIPT} endobj\n`]),
    ],
    [
      'leading zeros in object numbers',
      file([PAGES, `0000000000001 0 obj ${CATALOG} endobj 0000000000005 0 obj ${SCRIPT} endobj\n`]),
    ],
    ['no space before obj', file([PAGES, `1 0obj ${CATALOG} endobj 5 0obj ${SCRIPT} endobj\n`])],
    [
      'objects inside an uncompressed stream',
      file([PAGES, stream(9, '/Foo /Bar', bytes(object(1, CATALOG), object(5, SCRIPT)))]),
    ],
    [
      'objects inside a comment and a string',
      file([PAGES, `8 0 obj << %1 0 obj ${CATALOG}\n /T (5 0 obj ${SCRIPT}) >> endobj\n`]),
    ],
    [
      'a catalog written directly in the trailer',
      file([PAGES, object(5, SCRIPT)], `trailer\n<< /Root ${CATALOG} >>\n`),
    ],
    [
      'an unterminated string before that trailer',
      file([PAGES, object(5, SCRIPT), '(\n'], `trailer\n<< /Root ${CATALOG} >>\n`),
    ],
    [
      'an indirect /Filter',
      file([
        PAGES,
        object(8, '/FlateDecode'),
        stream(9, `/Type /ObjStm ${LAYOUT} /Filter 8 0 R`, compress(STORED)),
      ]),
    ],
    [
      'an indirect /N and /First',
      file([
        PAGES,
        object(7, String(HEADER.length)),
        object(8, '2'),
        stream(9, '/Type /ObjStm /N 8 0 R /First 7 0 R /Filter [/FlateDecode]', compress(STORED)),
      ]),
    ],
    [
      'an object stream without /Type',
      file([PAGES, stream(9, `${LAYOUT} /Filter /FlateDecode`, compress(STORED))]),
    ],
    [
      'a PNG predictor',
      file([
        PAGES,
        stream(
          9,
          `/Type /ObjStm ${LAYOUT} /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 16 >>`,
          pngRows(),
        ),
      ]),
    ],
    [
      'a fake /Encrypt trailer inside a stream',
      file([PAGES, HIDDEN, stream(10, '', bytes('trailer << /Encrypt 1 0 R >>'))]),
    ],
    [
      'a fake /Encrypt trailer between objects',
      file([PAGES, HIDDEN, 'trailer << /Encrypt 1 0 R >>\n']),
    ],
    [
      'a page-open event on an object with a wrong /Type',
      file([
        PLAIN_CATALOG,
        PAGES,
        object(3, '<< /Type /Foo /Parent 2 0 R /AA << /O 5 0 R >> >>'),
        object(5, SCRIPT),
      ]),
    ],
    [
      'an /AA dictionary shared by an annotation and a page',
      file([
        PLAIN_CATALOG,
        object(3, '<< /Type /Annot /AA 6 0 R >>'),
        object(4, '<< /Type /Page /AA 6 0 R >>'),
        object(5, SCRIPT),
        object(6, '<< /C 5 0 R >>'),
      ]),
    ],
  ];

  it.each(cases)('detects %s', async (_name, pdf) => {
    const { ids, assessment } = await scan(pdf);
    expect(ids).toContain('auto-javascript');
    expect(assessment.level).toBe('high-risk');
  });

  it('does not vouch for an object stream whose filter has two definitions', async () => {
    const { deep, ids } = await scan(
      file([
        PAGES,
        object(8, '/FlateDecode'),
        object(8, '/RunLengthDecode'),
        stream(9, `/Type /ObjStm ${LAYOUT} /Filter 8 0 R`, compress(STORED)),
      ]),
    );
    expect(deep?.status).toBe('partial');
    expect(ids).toContain('objstm-uninspected');
  });
});

describe('incomplete analysis is never silent', () => {
  const exploit = object(999, '<< /S /JavaScript /JS (Collab.collectEmailInfo) >>');

  it('checks scripts beyond the 200th and reports the ones it skips', async () => {
    const dummies = Array.from({ length: 300 }, (_, index) =>
      object(100 + index, '<< /S /JavaScript /JS (x) >>'),
    );
    const pdf = file([PLAIN_CATALOG, ...dummies, exploit]);
    expect((await scan(pdf)).ids).toContain('exploit-script-patterns');
    const limited = await scan(pdf, { maxScripts: 200 });
    expect(limited.deep).toMatchObject({ status: 'partial', limitReached: true });
    expect(limited.ids).toContain('analysis-incomplete');
  });

  it('checks scripts beyond 2 MB and reports truncated ones', async () => {
    const script = compress('//', 'x\n'.repeat(1_200_000), 'Collab.collectEmailInfo');
    const pdf = file([
      PLAIN_CATALOG,
      object(5, '<< /S /JavaScript /JS 6 0 R >>'),
      stream(6, '/Filter /FlateDecode', script),
    ]);
    expect((await scan(pdf)).ids).toContain('exploit-script-patterns');
    expect((await scan(pdf, { maxScriptBytes: 1000 })).ids).toContain('analysis-incomplete');
  });

  it('reads scripts up to the real /Length when it is indirect', async () => {
    const script = bytes('x = 1; //endstream\nCollab.collectEmailInfo');
    const { ids } = await scan(
      file([
        PLAIN_CATALOG,
        object(5, '<< /S /JavaScript /JS 6 0 R >>'),
        bytes('6 0 obj\n<< /Length 7 0 R >>\nstream\n', script, '\nendstream\nendobj\n'),
        object(7, String(script.length)),
      ]),
    );
    expect(ids).toContain('exploit-script-patterns');
  });

  it('reports an object stream that is cut short', async () => {
    const data = compress(STORED);
    const { deep, ids } = await scan(
      file([
        PAGES,
        stream(9, `/Type /ObjStm ${LAYOUT} /Filter /FlateDecode`, data.subarray(0, 60)),
      ]),
    );
    expect(deep?.status).toBe('partial');
    expect(ids).toContain('objstm-uninspected');
  });

  it('reports structures nested too deeply', async () => {
    const { ids } = await scan(file([object(1, `${'['.repeat(100)}${SCRIPT}${']'.repeat(100)}`)]));
    expect(ids).toContain('analysis-incomplete');
  });

  it('finds scripts in an XFA array that is itself indirect', async () => {
    const xfa = compress('<xfa:script>Collab.collectEmailInfo</xfa:script>');
    const { ids } = await scan(
      file([
        object(1, '<< /Type /Catalog /AcroForm << /XFA 6 0 R >> >>'),
        object(6, '[(template) 7 0 R]'),
        stream(7, '/Filter /FlateDecode', xfa),
      ]),
    );
    expect(ids).toContain('exploit-script-patterns');
  });
});

describe('obfuscation inside object streams', () => {
  it('reports hexadecimal escapes there too', async () => {
    const data = compress(STORED.replace('/JavaScript', '/J#61vaScript'));
    const { ids } = await scan(
      file([PAGES, stream(9, `/Type /ObjStm ${LAYOUT} /Filter /FlateDecode`, data)]),
    );
    expect(ids).toContain('hex-obfuscation');
  });
});

describe('false positives', () => {
  it('still treats keywords in plain stream text, strings and comments as context', async () => {
    const { assessment } = await scan(
      file([
        PLAIN_CATALOG,
        PAGES,
        stream(9, '', bytes('BT (Use /JavaScript with /OpenAction) Tj ET')),
        object(10, '<< /T (/JS) % /Launch\n >>'),
      ]),
    );
    expect(assessment.level).toBe('none-detected');
  });
});

describe('hostile files stay within the time limit', () => {
  const fill = (unit: string) => {
    const data = new Uint8Array(4 * 1024 * 1024);
    const pattern = bytes(unit);
    for (let index = 0; index < data.length; index++) {
      data[index] = pattern[index % pattern.length] ?? 0;
    }
    data.set(bytes('%PDF-1.7\n'));
    return data;
  };

  it.each([
    ['unterminated strings', '1 0 obj (\n'],
    ['unterminated hex strings', '1 0 obj <\n'],
    ['streams without an end', '1 0 obj<<>>stream\n'],
    ['nested dictionaries', '1 0 obj<<'],
    ['trailers', 'trailer<<(\n'],
    ['comment lines', '%\nobj %\n1 0 obj'],
  ])('%s', { timeout: 30_000 }, async (_name, unit) => {
    const started = Date.now();
    // A quarter of the default byte budget, so the test does not slow down others on CI.
    await scan(fill(unit), { timeBudgetMs: 5_000, maxParsedBytes: 64 * 1024 * 1024 });
    // The time budget, plus the keyword scan and room for slow or busy test machines.
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});

describe('inflateTolerant', () => {
  const samples: readonly [string, Uint8Array][] = [
    ['empty', new Uint8Array(0)],
    ['text', bytes('hello hello hello '.repeat(5000))],
    ['random', pseudoRandomBytes(200_000, 7)],
    ['zeros', new Uint8Array(300_000)],
  ];

  it.each(samples)('matches zlib for %s data at every level', (_name, data) => {
    for (const level of [0, 1, 6, 9]) {
      const result = inflateTolerant(Uint8Array.from(deflateSync(data, { level })), 1 << 20);
      expect(result.status).toBe('ok');
      expect(Buffer.from(result.bytes).equals(data)).toBe(true);
    }
  });

  it('keeps all output when bytes follow the data or the checksum is wrong', async () => {
    const data = pseudoRandomBytes(400_000, 3).map((byte) => byte & 0x3f);
    const packed = Uint8Array.from(deflateSync(data));
    const badChecksum = packed.slice();
    badChecksum[badChecksum.length - 1] = (badChecksum.at(-1) ?? 0) ^ 0xff;
    for (const input of [bytes(packed, 'X'), badChecksum]) {
      const result = await inflateBounded(input, 1 << 20);
      expect(result.status).toBe('ok');
      expect(Buffer.from(result.bytes).equals(data)).toBe(true);
    }
  });

  it('reports truncated input, bad headers and the output cap', () => {
    const packed = Uint8Array.from(deflateSync(bytes('abc '.repeat(10_000))));
    expect(inflateTolerant(packed.subarray(0, packed.length - 10), 1 << 20).status).toBe('partial');
    expect(inflateTolerant(packed, 100)).toMatchObject({ status: 'truncated' });
    expect(inflateTolerant(packed, 100).bytes).toHaveLength(100);
    expect(inflateTolerant(bytes('no zlib'), 100).status).toBe('failed');
    expect(inflateTolerant(bytes([0x78, 0x01, 0x07]), 100).status).toBe('failed');
  });

  it('never throws on corrupted data', () => {
    const packed = Uint8Array.from(deflateSync(pseudoRandomBytes(2000, 5).map((b) => b & 15)));
    for (let seed = 0; seed < 500; seed++) {
      const corrupt = packed.slice();
      corrupt[2 + ((seed * 31) % (corrupt.length - 2))] = (seed * 97) & 0xff;
      expect(inflateTolerant(corrupt, 10_000).bytes.length).toBeLessThanOrEqual(10_000);
    }
  });
});

describe('undoPredictor', () => {
  const params = { predictor: 15, colors: 1, bitsPerComponent: 8, columns: 3 };

  it('reverses every PNG row filter', () => {
    const rows = bytes([0, 1, 2, 3], [1, 1, 1, 1], [2, 1, 1, 1], [3, 1, 1, 1], [4, 1, 1, 1]);
    expect(Array.from(undoPredictor(rows, params) ?? [])).toEqual([
      1, 2, 3, 1, 2, 3, 2, 3, 4, 2, 3, 4, 3, 4, 5,
    ]);
  });

  it('reverses the TIFF predictor and refuses unsupported settings', () => {
    const data = bytes([1, 1, 1, 5, 1, 1]);
    expect(Array.from(undoPredictor(data, { ...params, predictor: 2 }) ?? [])).toEqual([
      1, 2, 3, 5, 6, 7,
    ]);
    expect(undoPredictor(data, { ...params, predictor: 1 })).toBe(data);
    expect(undoPredictor(data, { ...params, predictor: 7 })).toBeNull();
    expect(undoPredictor(data, { ...params, columns: 0 })).toBeNull();
    expect(undoPredictor(data, { ...params, bitsPerComponent: 3 })).toBeNull();
  });
});
