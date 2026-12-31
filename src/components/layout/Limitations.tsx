/** What a result means and what it does not. */
export function Limitations() {
  return (
    <section className="about__part about__part--sheet" aria-labelledby="limitations-heading">
      <h2 id="limitations-heading" className="about__title">
        What a static scan can and cannot tell you
      </h2>
      <ul className="about__list">
        <li>
          It finds the structures that let a PDF run code or act on its own: scripts, automatic
          actions, launch actions, embedded files and similar features, including ones hidden inside
          compressed object streams.
        </li>
        <li>
          It checks scripts for patterns used by known exploits, but never runs them, so heavily
          obfuscated code can go unrecognized. Encrypted content cannot be inspected.
        </li>
        <li>
          Features such as forms and scripts are common in legitimate documents. A finding is a
          reason to look closer, not proof of malware, and a clean result is not proof of safety.
        </li>
      </ul>
    </section>
  );
}
