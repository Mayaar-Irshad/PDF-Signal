import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guideDocument, guideUrl, SITE_URL, siteMap, startPageTags } from '../../site/seo';
import { GUIDES } from '../../src/guides/guideList';
import { renderGuides, renderStartPage } from '../../src/prerender';
import { CONTENT_SECURITY_POLICY } from '../../vite.config';

const ROOT = resolve(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const guides = renderGuides().map(({ guide, body }) => ({
  guide,
  html: guideDocument(guide, body, ['assets/index.css'], CONTENT_SECURITY_POLICY),
}));

function structuredData(html: string): unknown {
  const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1];
  return JSON.parse(json ?? '');
}

describe('prerendered start page', () => {
  const html = renderStartPage();

  it('contains its text without running a script', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('Check a PDF before you open it.');
    expect(html).toContain('What it looks for');
    expect(html).toContain('Your file stays on this device');
  });

  it('links to every guide', () => {
    for (const guide of GUIDES) {
      expect(html).toContain(`href="./${guide.slug}/"`);
    }
  });

  it('has valid structured data', () => {
    const tag = startPageTags({ title: 't', description: '</script>' }).find(
      ({ attrs }) => attrs?.type === 'application/ld+json',
    );
    expect(tag?.children).not.toContain('</script>');
    expect(JSON.parse(tag?.children as string)).toMatchObject({ '@context': 'https://schema.org' });
  });
});

describe.each(guides)('guide $guide.slug', ({ guide, html }) => {
  it('has one main heading and its own address', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(`<link rel="canonical" href="${guideUrl(guide)}">`);
    expect(structuredData(html)).toMatchObject({ '@context': 'https://schema.org' });
  });

  it('has the tags that search engines and link previews read', () => {
    for (const name of [
      'description',
      'robots',
      'twitter:card',
      'twitter:title',
      'twitter:image',
    ]) {
      expect(html.match(new RegExp(`<meta name="${name}"`, 'g')), name).toHaveLength(1);
    }
    for (const name of ['og:title', 'og:description', 'og:url', 'og:image', 'og:type']) {
      expect(html.match(new RegExp(`<meta property="${name}"`, 'g')), name).toHaveLength(1);
    }
    expect(html).not.toContain('noindex');
  });

  it('runs no script and keeps the security policy', () => {
    expect(html.match(/<script(?! type="application\/ld\+json")/g)).toBeNull();
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).toContain('http-equiv="Content-Security-Policy"');
  });

  it('links only to pages and anchors that exist', () => {
    const known = new Set(['../', '#main', ...GUIDES.map(({ slug }) => `../${slug}/`)]);
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(
      links.filter((link) => !known.has(link) && !link.startsWith('https://github.com/')),
    ).toEqual([]);
  });

  it('has a title and description that fit in search results', () => {
    expect(guide.title.length).toBeLessThanOrEqual(65);
    expect(guide.description.length).toBeLessThanOrEqual(165);
  });
});

describe('site map and shared files', () => {
  it('lists every page, and robots.txt points to it', () => {
    const map = siteMap(GUIDES);
    expect(map.match(/<loc>/g)).toHaveLength(GUIDES.length + 1);
    expect(read('public/robots.txt')).toContain(`Sitemap: ${SITE_URL}sitemap.xml`);
  });

  it('ships the images that previews refer to', () => {
    expect(existsSync(resolve(ROOT, 'public/social-preview.png'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'public/apple-touch-icon.png'))).toBe(true);
  });

  it('uses the same start page title in the HTML and in the app', () => {
    const title = /<title>(.*?)<\/title>/.exec(read('index.html'))?.[1] ?? '';
    expect(title).not.toBe('');
    expect(read('src/app/App.tsx')).toContain(`'${title}'`);
  });
});
