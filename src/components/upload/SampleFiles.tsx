import { useState } from 'react';
import {
  createSampleFile,
  isSampleAvailable,
  SAMPLES,
  type SampleDefinition,
} from '../../features/samples/samplePdfs';
import type { KeywordInterpretation } from '../../features/pdf-analysis/types/analysis';
import { SAMPLE_MAPS } from '../landing/sampleMaps';
import { FileMapView } from '../results/FileMapView';

const RUNS_CODE = ['/OpenAction', '/JavaScript', '/JS'].map((name): KeywordInterpretation => ({
  name,
  status: 'danger',
  text: '',
  hiddenCount: 0,
}));

interface SampleFilesProps {
  readonly onFileSelected: (file: File) => void;
}

/** Lets people try the scanner with harmless, synthetic PDFs generated in the browser. */
export function SampleFiles({ onFileSelected }: SampleFilesProps) {
  const [error, setError] = useState<string | null>(null);
  const samples = SAMPLES.filter(isSampleAvailable);

  const choose = (sample: SampleDefinition) => {
    setError(null);
    createSampleFile(sample).then(onFileSelected, () => {
      setError('The sample could not be created in this browser.');
    });
  };

  return (
    <section className="samples" aria-labelledby="samples-heading">
      <h2 id="samples-heading" className="landing-heading">
        No suspicious file at hand? Try a harmless one
      </h2>
      <ul className="samples__list">
        {samples.map((sample) => (
          <li key={sample.id}>
            <button
              type="button"
              className={`sample-button sample-button--${sample.id}`}
              onClick={() => {
                choose(sample);
              }}
            >
              <span className="sample-button__page">
                <FileMapView map={SAMPLE_MAPS[sample.id]} interpretations={RUNS_CODE} highRisk />
              </span>
              <span className="sample-button__text">
                <span className="sample-button__title">{sample.title}</span>{' '}
                <span className="sample-button__description">{sample.description}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {error !== null && (
        <p className="samples__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
