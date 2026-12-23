export interface GuideInfo {
  /** Folder of the page, directly below the site root. */
  readonly slug: string;
  /** Title in search results and browser tabs. */
  readonly title: string;
  /** Description in search results. */
  readonly description: string;
  readonly heading: string;
  /** The answer in short, shown below the heading and on the start page. */
  readonly summary: string;
  /** Date of the last change to the content (YYYY-MM-DD). */
  readonly updated: string;
}

export const CHECK_PDF: GuideInfo = {
  slug: 'check-pdf-for-malware',
  title: 'How to check a PDF for malware before opening it · PDF Signal',
  description:
    'Six steps to check a suspicious PDF without opening it or uploading it: what to look for, how to read the result, and what to do if you already opened the file.',
  heading: 'How to check a PDF for malware before opening it',
  summary:
    'Leave the file closed, check where it came from, scan its structure for scripts and automatic actions, and look up its hash. None of these steps needs an upload.',
  updated: '2026-12-23',
};

export const PDFID_ONLINE: GuideInfo = {
  slug: 'pdfid-online',
  title: 'PDFiD online: run a PDFiD scan in your browser · PDF Signal',
  description:
    'Get PDFiD keyword counts for a PDF without installing Python or uploading the file. Includes sample output and what a keyword count misses.',
  heading: 'PDFiD online, without installing or uploading anything',
  summary:
    'PDF Signal counts the same keywords as pdfid.py 0.2.10 inside your browser, then looks into the compressed parts that a keyword count cannot see.',
  updated: '2026-12-23',
};

export const PDF_KEYWORDS: GuideInfo = {
  slug: 'pdf-keywords',
  title: 'What /OpenAction, /JS and /Launch mean in a PDF · PDF Signal',
  description:
    'A plain-language reference to the PDF keywords that PDFiD counts: what /OpenAction, /JS, /AA, /Launch, /ObjStm and others do, and when they are harmless.',
  heading: 'What /OpenAction, /JS, /Launch and other PDF keywords mean',
  summary:
    'Each keyword names a feature of the PDF format. Most appear in harmless documents too, so what matters is what they do together.',
  updated: '2026-12-23',
};

export const GUIDES: readonly GuideInfo[] = [CHECK_PDF, PDFID_ONLINE, PDF_KEYWORDS];
