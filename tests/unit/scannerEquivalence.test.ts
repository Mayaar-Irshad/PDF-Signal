import { describe, expect, it } from 'vitest';
import { analyzeEof } from '../../src/features/pdf-analysis/engine/analyzeEof';
import { scanKeywords } from '../../src/features/pdf-analysis/engine/scanKeywords';
import { bytes } from '../fixtures/createTestPdf';
import { FIXTURES } from '../fixtures/fixtureDefinitions';
import { referenceEof, referenceScanKeywords } from '../fixtures/referenceScanner';

/**
 * The engine jumps between landmarks instead of visiting every byte. These tests hold it to the
 * byte-by-byte rules of pdfid.py on inputs assembled from everything that is easy to get wrong.
 */

const OPTIONS = { startOffset: 0, collectNames: true, maxDistinctNames: 50, maxDates: 20 };

/** Small deterministic generator, so a failure can be reproduced from its seed. */
function randomSource(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

const FRAGMENTS: readonly string[] = [
  ...['/', '#', '%', ':', '<<', '>>', '(', ')', ' ', '\n', '\r', '\t', 'x', 'l', 'm', 'j', '7'],
  ...['%%EOF', '%%EOF\n', '%%EOF\r', '%%EOF\r\n', '%%EOF ', '%%E', '%%EO', '%%%EOF'],
  ...['obj', 'endobj', 'stream', 'endstream', 'xref', 'startxref', 'trailer', 'endobjx'],
  ...['/JS', '/J#53', '/#4a#53', '/JavaScript', '/Page', '/Pages', '/obj', '/A#ZZobj', '/JS#ZZ'],
  ...['/Colors', '/Color#73', '16777216', '16777217', '00016777217', '/99999999', '/#b2', '#4D'],
  ...['D:', 'D', 'D:20240101120000', "D:20240101120000+01'00", "Z00'00", '/A#4D:20240101120000 '],
  ...['A'.repeat(255), 'A'.repeat(256), 'A'.repeat(257), '7'.repeat(300), '#41'.repeat(130)],
];

function expectSame(input: Uint8Array, startOffset: number, label: string): void {
  const options = { ...OPTIONS, startOffset };
  expect(scanKeywords(input, options), label).toEqual(referenceScanKeywords(input, options));
  expect(analyzeEof(input, startOffset), label).toMatchObject(referenceEof(input, startOffset));
}

describe('landmark scanner', () => {
  it.each(FIXTURES.map((fixture) => [fixture.id, fixture] as const))(
    'agrees with the byte-by-byte rules on fixture %s',
    (id, fixture) => {
      expectSame(fixture.build(), 0, id);
    },
  );

  it('agrees on random combinations of tricky fragments', () => {
    const random = randomSource(20261223);
    for (let round = 0; round < 3000; round++) {
      let text = '';
      for (let count = 1 + random(30); count > 0; count--) {
        text += FRAGMENTS[random(FRAGMENTS.length)] ?? '';
        if (random(12) === 0) {
          text += String.fromCharCode(random(256));
        }
      }
      expectSame(bytes(Array.from(text, (c) => c.charCodeAt(0))), random(4), JSON.stringify(text));
    }
  });

  it('agrees on random bytes at every alignment', () => {
    const random = randomSource(7);
    const noise = Uint8Array.from({ length: 40_000 }, () => random(256));
    for (let offset = 0; offset < 5; offset++) {
      expectSame(noise.subarray(offset, noise.length - offset), 0, `offset ${offset}`);
    }
  });
});
