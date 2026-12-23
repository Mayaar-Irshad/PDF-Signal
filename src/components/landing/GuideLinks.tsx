import { GUIDES } from '../../guides/guideList';

/** Links from the start page to the guides. */
export function GuideLinks() {
  return (
    <section className="guide-links" aria-labelledby="guides-heading">
      <h2 id="guides-heading" className="landing-heading">
        Guides to checking PDFs
      </h2>
      <ul className="guide-links__list">
        {GUIDES.map((guide) => (
          <li key={guide.slug}>
            <h3>
              <a href={`./${guide.slug}/`}>{guide.heading}</a>
            </h3>
            <p>{guide.summary}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
