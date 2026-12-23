import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PdfDropzone } from '../../src/components/upload/PdfDropzone';

const MB = 1024 * 1024;

function setup() {
  const onFilesSelected = vi.fn<(files: readonly File[]) => void>();
  render(<PdfDropzone onFilesSelected={onFilesSelected} maxFileSizeBytes={10 * MB} />);
  return { onFilesSelected, user: userEvent.setup({ applyAccept: false }) };
}

const pdf = () => new File(['%PDF-1.7\n'], 'doc.pdf', { type: 'application/pdf' });

function drop(files: File[]) {
  fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: { files, types: ['Files'] } });
}

describe('PdfDropzone', () => {
  it('offers an accessible picker that states the accepted type and size limit', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Choose PDF files' });
    expect(button).toHaveAccessibleDescription(/up to 10 MB each/);
    expect(screen.getByRole('heading', { name: 'Drop PDFs here' })).toBeInTheDocument();
    expect(screen.getByTestId('file-input')).toHaveAttribute('accept', '.pdf,application/pdf');
    expect(screen.getByTestId('file-input')).toHaveAttribute('multiple');
  });

  it('opens the file chooser from the keyboard', async () => {
    const { user } = setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Choose PDF files' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(click).toHaveBeenCalledTimes(2);
    click.mockRestore();
  });

  it('passes a picked file on, regardless of its declared type', async () => {
    const { onFilesSelected, user } = setup();
    const disguised = new File(['%PDF-1.7'], 'photo.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('file-input'), disguised);
    expect(onFilesSelected).toHaveBeenCalledWith([disguised]);
  });

  it('allows picking the same file twice', async () => {
    const { onFilesSelected, user } = setup();
    const file = pdf();
    await user.upload(screen.getByTestId('file-input'), file);
    await user.upload(screen.getByTestId('file-input'), file);
    expect(onFilesSelected).toHaveBeenCalledTimes(2);
  });

  it('accepts a single dropped file', () => {
    const { onFilesSelected } = setup();
    const file = pdf();
    drop([file]);
    expect(onFilesSelected).toHaveBeenCalledWith([file]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('passes on every file of a drop or a selection', async () => {
    const { onFilesSelected, user } = setup();
    const files = [pdf(), pdf(), pdf()];
    drop(files);
    expect(onFilesSelected).toHaveBeenLastCalledWith(files);
    await user.upload(screen.getByTestId('file-input'), files);
    expect(onFilesSelected).toHaveBeenCalledTimes(2);
    expect(onFilesSelected).toHaveBeenLastCalledWith(files);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains an empty drop and clears the message after a valid drop', () => {
    const { onFilesSelected } = setup();
    drop([]);
    expect(screen.getByRole('alert')).toHaveTextContent(/Nothing was dropped/);
    drop([pdf()]);
    expect(onFilesSelected).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a drag state only for file drags', () => {
    setup();
    const zone = screen.getByTestId('dropzone');
    fireEvent.dragOver(zone, { dataTransfer: { types: ['text/plain'], dropEffect: 'none' } });
    expect(zone).not.toHaveClass('dropzone--active');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(zone).toHaveClass('dropzone--active');
    expect(screen.getByRole('heading', { name: 'Drop to scan' })).toBeInTheDocument();
    fireEvent.dragLeave(zone, { relatedTarget: document.body });
    expect(zone).not.toHaveClass('dropzone--active');
  });
});
