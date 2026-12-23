import react from '@vitejs/plugin-react';
import { createServer, type Plugin } from 'vite';
import type * as Prerender from '../src/prerender';
import { guideDocument, siteMap, startPageTags } from './seo.ts';

const EMPTY_ROOT = '<div id="root"></div>';

/** Loads src/prerender.tsx in Node.js and returns the finished HTML of all pages. */
async function renderPages(root: string, define: Record<string, unknown>) {
  const server = await createServer({
    configFile: false,
    root,
    define,
    mode: 'production',
    logLevel: 'error',
    appType: 'custom',
    plugins: [react()],
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const module = (await server.ssrLoadModule('/src/prerender.tsx')) as typeof Prerender;
    return { startPage: module.renderStartPage(), guides: module.renderGuides() };
  } finally {
    await server.close();
  }
}

/**
 * Writes the start page's content into index.html and adds the guides and the site map, so the
 * site is complete before any script runs. Only affects production builds.
 */
export function prerender(contentSecurityPolicy: string): Plugin {
  let pages: ReturnType<typeof renderPages> | undefined;
  return {
    name: 'pdf-signal-prerender',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      pages = renderPages(config.root, config.define ?? {});
      // Reported by the hooks below, which await it.
      pages.catch(() => undefined);
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const rendered = await pages;
        const title = /<title>([^<]+)<\/title>/.exec(html)?.[1];
        const description = /name="description"\s+content="([^"]+)"/.exec(html)?.[1];
        if (!rendered || !title || !description || !html.includes(EMPTY_ROOT)) {
          throw new Error('index.html needs a title, a description and an empty root element.');
        }
        return {
          html: html.replace(EMPTY_ROOT, () => `<div id="root">${rendered.startPage}</div>`),
          tags: startPageTags({ title, description }),
        };
      },
    },
    async generateBundle(_options, bundle) {
      const { guides } = (await pages) ?? { guides: [] };
      const stylesheets = Object.keys(bundle).filter((file) => file.endsWith('.css'));
      for (const { guide, body } of guides) {
        this.emitFile({
          type: 'asset',
          fileName: `${guide.slug}/index.html`,
          source: guideDocument(guide, body, stylesheets, contentSecurityPolicy),
        });
      }
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: siteMap(guides.map(({ guide }) => guide)),
      });
    },
  };
}
