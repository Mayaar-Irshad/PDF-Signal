import { describe, expect, it } from 'vitest';
import { SAMPLE_MAPS } from '../../src/components/landing/sampleMaps';
import { analyzePdf } from '../../src/features/pdf-analysis/engine/analyzePdf';
import type { FileMap } from '../../src/features/pdf-analysis/types/analysis';
import { createSampleFile, SAMPLES } from '../../src/features/samples/samplePdfs';

async function mapOf(id: string): Promise<FileMap> {
  const file = await createSampleFile(SAMPLES.find((sample) => sample.id === id)!);
  let map: FileMap | undefined;
  await analyzePdf(new Uint8Array(await file.arrayBuffer()), {
    sha256: 'a'.repeat(64),
    onFileMap: (value) => {
      map = value;
    },
  });
  return map!;
}

describe('pictures of the built-in samples', () => {
  it.each(['clean', 'auto-javascript'] as const)('shows the real map of %s', async (id) => {
    expect(SAMPLE_MAPS[id]).toEqual(await mapOf(id));
  });

  it('shows the hidden script as one compressed stream', async () => {
    // The length and mix of the compressed bytes depend on the browser's compressor.
    const real = await mapOf('hidden-javascript');
    const picture = SAMPLE_MAPS['hidden-javascript'];
    expect(picture.markers).toEqual(real.markers);
    expect(picture.cells.indexOf('data')).toBe(
      real.cells.findIndex((cell) => cell !== 'structure'),
    );
  });
});
