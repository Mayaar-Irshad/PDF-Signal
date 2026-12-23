import { APP_CONFIG } from '../../config/appConfig';

export function AppHeader() {
  return (
    <header className="app-header">
      <h1 className="app-header__name">{APP_CONFIG.name}</h1>
      <p className="app-header__promise">Files are scanned in this browser and never uploaded</p>
    </header>
  );
}
