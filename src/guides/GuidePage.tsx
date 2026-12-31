import type { ReactNode } from 'react';
import { AppFooter } from '../components/layout/AppFooter';
import { SecurityPattern } from '../components/brand/SecurityPattern';
import { AppHeader } from '../components/layout/AppHeader';
import { GUIDES, type GuideInfo } from './guideList';

interface GuidePageProps {
  readonly guide: GuideInfo;
  readonly children: ReactNode;
}

/** The frame of a guide: a static page one folder below the scanner, without any script. */
export function GuidePage({ guide, children }: GuidePageProps) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <AppHeader onBrand homeHref="../" />
      <main id="main" className="app-main" tabIndex={-1}>
        <div className="guide-hero">
          <SecurityPattern className="security-pattern--fade" />
          <h1 className="guide__title">{guide.heading}</h1>
          <p className="guide__lead">{guide.summary}</p>
          <p>
            <a className="button guide__action" href="../">
              Open the PDF scanner
            </a>
          </p>
        </div>
        <article className="guide">{children}</article>
        <nav className="guide-more" aria-labelledby="more-heading">
          <h2 id="more-heading">More guides</h2>
          <ul>
            {GUIDES.filter((other) => other.slug !== guide.slug).map((other) => (
              <li key={other.slug}>
                <a href={`../${other.slug}/`}>{other.heading}</a>
              </li>
            ))}
          </ul>
        </nav>
      </main>
      <AppFooter />
    </>
  );
}
