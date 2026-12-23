import { useState } from 'react';
import type {
  FileMap,
  FileMapCell,
  KeywordInterpretation,
} from '../../features/pdf-analysis/types/analysis';
import { FileMapView } from './FileMapView';
import { markerTone } from './markerTone';

const KIND_LABELS: Record<FileMapCell, string> = {
  structure: 'Document structure',
  text: 'Readable stream data',
  data: 'Compressed or binary stream data',
  stray: 'Binary data outside streams',
  outside: 'Before the header or after the end marker',
};

interface FileMapPanelProps {
  readonly map: FileMap;
  readonly interpretations: readonly KeywordInterpretation[];
  readonly highRisk: boolean;
}

/** The page-shaped map with its legend and a list of the marked keywords. */
export function FileMapPanel({ map, interpretations, highRisk }: FileMapPanelProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const kinds = (Object.keys(KIND_LABELS) as FileMapCell[]).filter((kind) =>
    map.cells.includes(kind),
  );
  const keywords = [...new Set(map.markers.map((marker) => marker.name))].map((name) => {
    const markers = map.markers.filter((marker) => marker.name === name);
    return { name, count: markers.length, first: markers[0]?.offset ?? 0 };
  });

  const hidden = interpretations.filter(
    ({ status, hiddenCount }) => hiddenCount > 0 && (status === 'danger' || status === 'review'),
  );

  return (
    <figure className="map-panel" aria-labelledby="map-caption">
      <FileMapView
        map={map}
        interpretations={interpretations}
        highRisk={highRisk}
        selected={selected}
        label="Map of the file, drawn as a page"
        sweep
      />
      <figcaption id="map-caption">The file from first byte to last, read like a page.</figcaption>
      {keywords.length > 0 && (
        <ul className="map-panel__keywords" aria-label="Keywords marked on the map">
          {keywords.map(({ name, count, first }) => (
            <li key={name}>
              <button
                type="button"
                className="map-keyword"
                aria-pressed={selected === name}
                onClick={() => {
                  setSelected(selected === name ? null : name);
                }}
              >
                <span
                  className={`swatch swatch--${markerTone(name, interpretations, highRisk)}`}
                  aria-hidden="true"
                />
                <code>{name}</code>
                <span className="map-keyword__place">
                  {count === 1
                    ? `at byte ${first.toLocaleString()}`
                    : `${count} places, first at byte ${first.toLocaleString()}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {hidden.length > 0 && (
        <p>
          Not on the map, because they are compressed inside object streams:{' '}
          {hidden.map(({ name }, index) => (
            <span key={name}>
              {index > 0 && ', '}
              <code>{name}</code>
            </span>
          ))}
          .
        </p>
      )}
      <ul className="map-panel__legend" aria-label="Map legend">
        {kinds.map((kind) => (
          <li key={kind}>
            <span className={`swatch swatch--${kind}`} aria-hidden="true" />
            {KIND_LABELS[kind]}
          </li>
        ))}
      </ul>
      {map.markersOmitted > 0 && (
        <p className="muted small">
          {map.markersOmitted.toLocaleString()} further keyword positions are not marked.
        </p>
      )}
    </figure>
  );
}
