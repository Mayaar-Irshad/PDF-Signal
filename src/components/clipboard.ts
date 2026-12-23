/** Copies text with the Clipboard API, which browsers only provide in secure contexts. */
export async function copyText(text: string): Promise<boolean> {
  const clipboard: { writeText?: (data: string) => Promise<void> } | undefined =
    typeof navigator === 'object' ? navigator.clipboard : undefined;
  if (clipboard?.writeText === undefined) {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
