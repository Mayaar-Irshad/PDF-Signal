import { describe, expect, it } from 'vitest';
import { analyzePdf } from '../../src/features/pdf-analysis/engine/analyzePdf';
import type { FileMap } from '../../src/features/pdf-analysis/types/analysis';
import { isFileMap } from '../../src/features/pdf-analysis/worker/protocol';
import { bytes } from '../fixtures/createTestPdf';
import { getFixture } from '../fixtures/fixtureDefinitions';

async function mapOf(input: Uint8Array, force = false): Promise<FileMap | null> {
  const maps: FileMap[] = [];
  await analyzePdf(input, { force, onFileMap: (map) => maps.push(map) });
  return maps[0] ?? null;
}

const filler = (length: number, value: (index: number) => number) =>
  Array.from({ length }, (_, index) => value(index));

describe('file map', () => {
  it('shows structure, readable and binary streams, stray data and data after the end', async () => {
    const block = 100_000;
    const map = await mapOf(
      bytes(
        '%PDF-1.7\n1 0 obj << /OpenAction 2 0 R >> stream\n',
        filler(block, () => 0x41),
        '\nendstream stream\n',
        filler(block, (index) => 0x80 + (index % 0x7f)),
        '\nendstream\n',
        filler(block, () => 0x20),
        filler(block, () => 0xff),
        '\n%%EOF\n',
        filler(block, () => 0x42),
      ),
    );
    expect(map?.cells).toHaveLength(24 * 34);
    const runs = map?.cells.filter((cell, index) => cell !== map.cells[index - 1]);
    expect(runs).toEqual(['text', 'data', 'structure', 'stray', 'outside']);
    expect(map?.markers).toEqual([{ name: '/OpenAction', offset: 20, cell: 0 }]);
  });

  it('records where keywords are, including escaped ones', async () => {
    const input = bytes(
      '%PDF-1.7\n/J#53 (x) ',
      filler(5_000, () => 0x20),
      '/Launch %%EOF',
    );
    const map = await mapOf(input);
    expect(map?.markers.map(({ name, offset }) => [name, offset])).toEqual([
      ['/JS', 9],
      ['/Launch', 5_019],
    ]);
    // Offset 5019 of 5033 bytes, in a map of 816 cells.
    expect(map?.markers[1]?.cell).toBe(813);
  });

  it('uses one cell per byte for tiny files and none for empty ones', async () => {
    expect((await mapOf(bytes('%PDF-1.7\nabc')))?.cells).toHaveLength(12);
    const empty = await mapOf(new Uint8Array(0), true);
    expect(empty).toMatchObject({ cells: [], markers: [] });
    expect(isFileMap(empty)).toBe(true);
  });

  it('is not drawn when the scan is skipped, and never changes the result', async () => {
    expect(await mapOf(bytes('no header'))).toBeNull();
    const input = getFixture('javascript-open-action').build();
    const now = () => new Date(0);
    const withMap = await analyzePdf(input, { now, onFileMap: () => undefined });
    const without = await analyzePdf(input, { now });
    expect({ ...withMap, deep: { ...withMap.deep, durationMs: 0 } }).toEqual({
      ...without,
      deep: { ...without.deep, durationMs: 0 },
    });
  });

  it('limits the number of markers', async () => {
    const map = await mapOf(bytes('%PDF-1.7\n', '/JS '.repeat(1000)));
    expect(map?.markers).toHaveLength(400);
    expect(map?.markersOmitted).toBe(600);
  });

  it.each([
    ['a null map', null],
    [
      'too many cells',
      { columns: 1, rows: 1, cells: ['data', 'data'], markers: [], markersOmitted: 0 },
    ],
    ['an unknown cell', { columns: 1, rows: 1, cells: ['<b>'], markers: [], markersOmitted: 0 }],
    [
      'a marker outside the map',
      {
        columns: 1,
        rows: 1,
        cells: ['data'],
        markers: [{ name: '/JS', offset: 0, cell: 1 }],
        markersOmitted: 0,
      },
    ],
  ])('rejects %s from the worker', (_, value) => {
    expect(isFileMap(value)).toBe(false);
  });
});
