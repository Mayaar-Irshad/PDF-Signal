/**
 * What search engines and link previews read: addresses, descriptions, structured data and the
 * site map. Kept outside src/, because these absolute addresses are only ever written into the
 * built pages as text. The app itself never requests them.
 */
import type { HtmlTagDescriptor } from 'vite';
import type { GuideInfo } from '../src/guides/guideList';

/** The public address. Other copies of the site name this one as the original. */
export const SITE_URL = 'https://pdfsignal.vercel.app/';
const REPOSITORY_URL = 'https://github.com/Mayaar-Irshad/PDF-Signal';

/** Date of the last change to the start page's content (YYYY-MM-DD). */
const START_PAGE_UPDATED = '2026-12-23';

export interface PageInfo {
  readonly url: string;
  readonly title: string;
  readonly description: string;
}

export function guideUrl(guide: GuideInfo): string {
  return `${SITE_URL}${guide.slug}/`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** JSON that cannot end the script element it is written into. */
function jsonLd(data: unknown): string {
  return JSON.stringify(data).replaceAll('<', '\\u003c');
}

function headTags(page: PageInfo, type: 'website' | 'article', data: unknown): HtmlTagDescriptor[] {
  const image = `${SITE_URL}social-preview.png`;
  const imageText =
    'PDF Signal: Check a PDF before you open it. A file drawn as a page, with a script and an automatic action marked.';
  const property = (name: string, content: string): HtmlTagDescriptor => ({
    tag: 'meta',
    attrs: { property: name, content },
    injectTo: 'head',
  });
  const named = (name: string, content: string, media?: string): HtmlTagDescriptor => ({
    tag: 'meta',
    attrs: { name, content, ...(media === undefined ? {} : { media }) },
    injectTo: 'head',
  });
  return [
    { tag: 'link', attrs: { rel: 'canonical', href: page.url }, injectTo: 'head' },
    // Allows long text excerpts and large image previews in search results.
    named('robots', 'index, follow, max-snippet:-1, max-image-preview:large'),
    named('application-name', 'PDF Signal'),
    named('author', 'PDF Signal'),
    named('theme-color', '#2338c6', '(prefers-color-scheme: light)'),
    named('theme-color', '#1f31ad', '(prefers-color-scheme: dark)'),
    property('og:type', type),
    property('og:site_name', 'PDF Signal'),
    property('og:locale', 'en_US'),
    property('og:title', page.title),
    property('og:description', page.description),
    property('og:url', page.url),
    property('og:image', image),
    property('og:image:type', 'image/png'),
    property('og:image:width', '1200'),
    property('og:image:height', '630'),
    property('og:image:alt', imageText),
    named('twitter:card', 'summary_large_image'),
    named('twitter:title', page.title),
    named('twitter:description', page.description),
    named('twitter:image', image),
    named('twitter:image:alt', imageText),
    // A data block, not a script: browsers do not run it, so the security policy allows it.
    {
      tag: 'script',
      attrs: { type: 'application/ld+json' },
      children: jsonLd(data),
      injectTo: 'head',
    },
  ];
}

export function startPageTags(page: Omit<PageInfo, 'url'>): HtmlTagDescriptor[] {
  return headTags({ ...page, url: SITE_URL }, 'website', {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${SITE_URL}#website`, name: 'PDF Signal', url: SITE_URL },
      {
        '@type': 'WebApplication',
        '@id': `${SITE_URL}#app`,
        name: 'PDF Signal',
        url: SITE_URL,
        description: page.description,
        applicationCategory: 'SecurityApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript and a current browser',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        image: `${SITE_URL}social-preview.png`,
        license: `${REPOSITORY_URL}/blob/main/LICENSE`,
        sameAs: REPOSITORY_URL,
        featureList: [
          'Scans PDFs in the browser without uploading them',
          'PDFiD-compatible keyword counts',
          'Finds scripts and actions hidden in compressed object streams',
          'Scans up to 200 files at once',
          'JSON report',
        ],
      },
    ],
  });
}

function guideTags(guide: GuideInfo): HtmlTagDescriptor[] {
  const url = guideUrl(guide);
  return headTags({ ...guide, url }, 'article', {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: guide.heading,
        description: guide.description,
        url,
        mainEntityOfPage: url,
        image: `${SITE_URL}social-preview.png`,
        dateModified: guide.updated,
        inLanguage: 'en',
        author: { '@type': 'Organization', name: 'PDF Signal', url: SITE_URL },
        isPartOf: { '@id': `${SITE_URL}#website` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'PDF Signal', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: guide.heading, item: url },
        ],
      },
    ],
  });
}

function tagToHtml({ tag, attrs = {}, children }: HtmlTagDescriptor): string {
  const attributes = Object.entries(attrs)
    .map(([name, value]) => ` ${name}="${escapeHtml(String(value))}"`)
    .join('');
  const content = typeof children === 'string' ? `${children}</${tag}>` : '';
  return `<${tag}${attributes}>${content}`;
}

/** A complete guide page. `stylesheets` are paths from the site root. */
export function guideDocument(
  guide: GuideInfo,
  body: string,
  stylesheets: readonly string[],
  contentSecurityPolicy: string,
): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(contentSecurityPolicy)}">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="referrer" content="no-referrer">
    <meta name="color-scheme" content="light dark">
    <title>${escapeHtml(guide.title)}</title>
    <meta name="description" content="${escapeHtml(guide.description)}">
    <link rel="icon" type="image/svg+xml" href="../favicon.svg">
    <link rel="apple-touch-icon" href="../apple-touch-icon.png">
${stylesheets.map((path) => `    <link rel="stylesheet" href="../${path}">`).join('\n')}
    ${guideTags(guide).map(tagToHtml).join('\n    ')}
  </head>
  <body>
    ${body}
  </body>
</html>
`;
}

export function siteMap(guides: readonly GuideInfo[]): string {
  const entries = [
    { url: SITE_URL, updated: START_PAGE_UPDATED },
    ...guides.map((guide) => ({ url: guideUrl(guide), updated: guide.updated })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(({ url, updated }) => `  <url><loc>${url}</loc><lastmod>${updated}</lastmod></url>`).join('\n')}
</urlset>
`;
}
