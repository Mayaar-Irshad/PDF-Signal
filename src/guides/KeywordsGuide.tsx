import { INDICATOR_EXPLANATIONS } from '../features/pdf-analysis/assessment/indicatorExplanations';
import { PDF_KEYWORDS } from './guideList';
import { GuidePage } from './GuidePage';

const GROUPS: readonly {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly names: readonly string[];
}[] = [
  {
    id: 'triggers',
    title: 'Keywords that start something',
    text: 'These decide when an action happens. They matter most when they lead to a script or a program.',
    names: ['/OpenAction', '/AA'],
  },
  {
    id: 'code',
    title: 'Keywords that run code or programs',
    text: 'These can do something outside the page itself.',
    names: ['/JS', '/JavaScript', '/Launch'],
  },
  {
    id: 'carriers',
    title: 'Keywords that carry or hide content',
    text: 'These hold other content, which needs a look of its own.',
    names: ['/EmbeddedFile', '/ObjStm', '/Encrypt', '/RichMedia'],
  },
  {
    id: 'forms-images',
    title: 'Forms, images and pages',
    text: 'These are common in ordinary documents and rarely mean much alone.',
    names: ['/AcroForm', '/XFA', '/JBIG2Decode', '/Colors > 2^24', '/Page'],
  },
];

function anchorFor(name: string): string {
  return name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function KeywordsGuide() {
  return (
    <GuidePage guide={PDF_KEYWORDS}>
      <h2>Which combinations are suspicious?</h2>
      <ul>
        <li>
          <code>/OpenAction</code> or <code>/AA</code> together with <code>/JS</code>: a script may
          run without a click.
        </li>
        <li>
          <code>/OpenAction</code> together with <code>/Launch</code>: the document may try to start
          a program when it is opened.
        </li>
        <li>
          <code>/ObjStm</code> with all other counts at zero: not suspicious by itself, but the
          counts say little until the object streams are unpacked.
        </li>
        <li>
          A keyword written with escape codes, such as <code>/J#61vaScript</code>: ordinary software
          has no reason to do this.
        </li>
      </ul>
      <p>
        An <code>/OpenAction</code> alone is often harmless. Many programs use it to open a document
        at the first page. <a href="../">PDF Signal</a> follows each action and tells you which case
        applies to your file.
      </p>
      {GROUPS.map((group) => (
        <section key={group.id} className="guide__group" aria-labelledby={group.id}>
          <h2 id={group.id}>{group.title}</h2>
          <p>{group.text}</p>
          {group.names.map((name) => {
            const explanation = INDICATOR_EXPLANATIONS[name];
            return (
              explanation !== undefined && (
                <section key={name} className="guide__keyword" aria-labelledby={anchorFor(name)}>
                  <h3 id={anchorFor(name)}>
                    <code>{name}</code>
                  </h3>
                  <p>{explanation.whatItIs}</p>
                  <p>{explanation.whyInvestigate}</p>
                  <p>{explanation.limits}</p>
                </section>
              )
            );
          })}
        </section>
      ))}
    </GuidePage>
  );
}
