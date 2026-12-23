/** A page of data with one marked place: what the scanner produces. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 22 30" aria-hidden="true" focusable="false">
      <path className="logo__page" d="M0 0h22v30H0z" />
      <path
        className="logo__lines"
        d="M3 4h16v3H3zM3 9h16v3H3zM3 14h3v3H3zM16 14h3v3h-3zM3 19h16v3H3zM3 24h9v3H3z"
      />
      <path className="logo__mark" d="M7 12h8v8H7z" />
    </svg>
  );
}
