import { APP_CONFIG } from '../../config/appConfig';
import { Logo } from '../brand/Logo';

interface AppHeaderProps {
  /** On the start page the header is part of the coloured area below it. */
  readonly onBrand?: boolean;
}

export function AppHeader({ onBrand = false }: AppHeaderProps) {
  return (
    <header className={onBrand ? 'app-header app-header--brand' : 'app-header'}>
      <h1 className="app-header__name">
        <Logo />
        {APP_CONFIG.name}
      </h1>
      <p className="app-header__promise">Files are scanned in this browser and never uploaded</p>
    </header>
  );
}
