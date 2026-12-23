const FINDS: readonly { readonly name: string; readonly title: string; readonly text: string }[] = [
  {
    name: '/OpenAction',
    title: 'Actions that start by themselves',
    text: 'What the document does on its own when it, or a page in it, is opened or closed.',
  },
  {
    name: '/JavaScript',
    title: 'Scripts and exploit code',
    text: 'Scripts anywhere in the file, checked for patterns known from real attacks.',
  },
  {
    name: '/Launch',
    title: 'Programs it tries to start',
    text: 'Launch actions, and whether they point to an executable file.',
  },
  {
    name: '/EmbeddedFile',
    title: 'Dangerous attachments',
    text: 'Programs, archives and macro documents carried inside the PDF.',
  },
  {
    name: '/J#61vaScript',
    title: 'Disguised keywords',
    text: 'Names written with escape codes to slip past simple scanners.',
  },
  {
    name: '/ObjStm',
    title: 'Content packed out of sight',
    text: 'Object streams are unpacked and searched like the rest of the file.',
  },
];

/** The kinds of findings, each with the PDF keyword it is known by. */
export function WhatItFinds() {
  return (
    <section className="finds" aria-labelledby="finds-heading">
      <h2 id="finds-heading" className="landing-heading">
        What it looks for
      </h2>
      <ul className="finds__list">
        {FINDS.map(({ name, title, text }) => (
          <li key={name}>
            <code className="finds__name">{name}</code>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
