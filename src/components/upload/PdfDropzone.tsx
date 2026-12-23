import { useId, useState, type DragEvent, type Ref } from 'react';
import { formatBytes } from '../../features/pdf-analysis/validation/validatePdfFile';
import { FileMapView } from '../results/FileMapView';
import { EXAMPLE_MAP } from './exampleMap';
import { FilePicker } from './FilePicker';

interface PdfDropzoneProps {
  readonly onFilesSelected: (files: readonly File[]) => void;
  readonly maxFileSizeBytes: number;
  readonly pickerButtonRef?: Ref<HTMLButtonElement>;
}

function containsFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

/**
 * The page-shaped drop target, with a file-picker button for keyboard and touch users. One file
 * opens its result; several are scanned as a batch.
 */
export function PdfDropzone({
  onFilesSelected,
  maxFileSizeBytes,
  pickerButtonRef,
}: PdfDropzoneProps) {
  const [dragging, setDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const hintId = useId();

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!containsFiles(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
      setDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) {
      setDropError('Nothing was dropped. Drop PDF files here, or use the button.');
      return;
    }
    setDropError(null);
    onFilesSelected(files);
  };

  return (
    <section
      className={`dropzone${dragging ? ' dropzone--active' : ''}`}
      aria-labelledby={`${hintId}-title`}
      data-testid="dropzone"
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <FileMapView map={EXAMPLE_MAP} interpretations={[]} highRisk={false} />
      <div className="dropzone__content">
        <h2 id={`${hintId}-title`} className="dropzone__title">
          {dragging ? 'Drop to scan' : 'Drop PDFs here'}
        </h2>
        <FilePicker
          onFilesSelected={onFilesSelected}
          buttonRef={pickerButtonRef}
          describedBy={hintId}
        />
        <p id={hintId} className="dropzone__hint">
          One or many, up to {formatBytes(maxFileSizeBytes)} each. They stay on this device.
        </p>
        {dropError !== null && (
          <p className="dropzone__error" role="alert">
            {dropError}
          </p>
        )}
      </div>
    </section>
  );
}
