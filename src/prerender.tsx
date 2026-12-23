/**
 * Renders the pages to HTML while the site is built, so that they can be read before (or
 * without) any script. Runs in Node.js only and is not part of the browser bundle.
 */
import { StrictMode, type ReactElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { App } from './app/App';
import { CheckPdfGuide } from './guides/CheckPdfGuide';
import { CHECK_PDF, PDF_KEYWORDS, PDFID_ONLINE, type GuideInfo } from './guides/guideList';
import { KeywordsGuide } from './guides/KeywordsGuide';
import { PdfidGuide } from './guides/PdfidGuide';

const PAGES: readonly (readonly [GuideInfo, ReactElement])[] = [
  [CHECK_PDF, <CheckPdfGuide />],
  [PDFID_ONLINE, <PdfidGuide />],
  [PDF_KEYWORDS, <KeywordsGuide />],
];

/** The start page; src/main.tsx takes it over in the browser. */
export function renderStartPage(): string {
  return renderToString(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

export function renderGuides(): { readonly guide: GuideInfo; readonly body: string }[] {
  return PAGES.map(([guide, page]) => ({ guide, body: renderToStaticMarkup(page) }));
}
