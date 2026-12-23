import { APP_CONFIG } from '../../config/appConfig';
import { Logo } from '../brand/Logo';

interface AppHeaderProps {
  /** On the start page the header is part of the coloured area below it. */
  readonly onBrand?: boolean;
  /** Address of the start page, on pages that have a heading of their own. */
  readonly homeHref?: string;
}

export function AppHeader({ onBrand = false, homeHref }: AppHeaderProps) {
  // The start page and the guides have a more specific main heading than the product name.
  const Name = onBrand || homeHref !== undefined ? 'p' : 'h1';
  const name = (
    <>
      <Logo />
      {APP_CONFIG.name}
    </>
  );
  return (
    <header className={onBrand ? 'app-header app-header--brand' : 'app-header'}>
      <Name className="app-header__name">
        {homeHref === undefined ? (
          name
        ) : (
          <a className="app-header__home" href={homeHref}>
            {name}
          </a>
        )}
      </Name>
      <p className="app-header__promise">Files are scanned in this browser and never uploaded</p>
    </header>
  );
}
