import { useId, useState, type DragEvent, type Ref } from 'react';
import { formatBytes } from '../../features/pdf-analysis/validation/validatePdfFile';
import { FilePicker } from './FilePicker';

interface PdfDropzoneProps {
  readonly onFilesSelected: (files: readonly File[]) => void;
  readonly maxFileSizeBytes: number;
  readonly pickerButtonRef?: Ref<HTMLButtonElement>;
  /** A file is being dragged over the page, which accepts it anywhere. */
  readonly highlighted?: boolean;
}

function containsFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

/**
 * The drop target, with a file-picker button for keyboard and touch users. One file
 * opens its result; several are scanned as a batch.
 */
export function PdfDropzone({
  onFilesSelected,
  maxFileSizeBytes,
  pickerButtonRef,
  highlighted = false,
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

  const active = dragging || highlighted;
  return (
    <section
      className={`dropzone${active ? ' dropzone--active' : ''}`}
      aria-labelledby={`${hintId}-title`}
      data-testid="dropzone"
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <svg className="dropzone__icon" viewBox="0 0 48 60" aria-hidden="true" focusable="false">
        <path className="dropzone__page" d="M2 2h30l14 14v42H2z" />
        <path className="dropzone__fold" d="M32 2v14h14" />
        <path className="dropzone__arrow" d="M24 24v22m-9-9 9 9 9-9" />
      </svg>
      <div className="dropzone__text">
        <h2 id={`${hintId}-title`} className="dropzone__title">
          {active ? 'Drop to scan' : 'Drop PDFs here'}
        </h2>
        <p id={hintId} className="dropzone__hint">
          <span>One or many, up to {formatBytes(maxFileSizeBytes)} each.</span>{' '}
          <span>They stay on this device.</span>
        </p>
        {dropError !== null && (
          <p className="dropzone__error" role="alert">
            {dropError}
          </p>
        )}
      </div>
      <FilePicker
        onFilesSelected={onFilesSelected}
        buttonRef={pickerButtonRef}
        describedBy={hintId}
      />
    </section>
  );
}
