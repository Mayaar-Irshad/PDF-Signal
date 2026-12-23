import { useRef, type Ref } from 'react';

interface FilePickerProps {
  /** Receives at least one file. */
  readonly onFilesSelected: (files: readonly File[]) => void;
  readonly buttonRef?: Ref<HTMLButtonElement> | undefined;
  readonly describedBy?: string | undefined;
  readonly label?: string;
  readonly primary?: boolean;
}

/**
 * A button that opens the system file chooser. The `accept` attribute only filters the
 * chooser for convenience; it is not validation, which happens in code after selection.
 */
export function FilePicker({
  onFilesSelected,
  buttonRef,
  describedBy,
  label = 'Choose PDF files',
  primary = true,
}: FilePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="file-input"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // Clear the input so choosing the same file again still triggers a new scan.
          event.currentTarget.value = '';
          if (files.length > 0) {
            onFilesSelected(files);
          }
        }}
      />
      <button
        ref={buttonRef}
        type="button"
        className={primary ? 'button button--primary' : 'button'}
        aria-describedby={describedBy}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </button>
    </>
  );
}
