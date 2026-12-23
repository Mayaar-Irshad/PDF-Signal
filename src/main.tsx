// Global styles first, so component styles (imported by App) can override them.
import './styles/tokens.css';
import './styles/global.css';
import './styles/accessibility.css';
import './styles/guide.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './app/App';
import { installTrustedTypesPolicy } from './security/trustedTypes';

// Must run before anything reaches a Trusted Types sink (the scan worker is the only one).
installTrustedTypesPolicy();

const container = document.getElementById('root');
if (container === null) {
  throw new Error('PDF Signal could not find its root element.');
}

const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

if (container.hasChildNodes()) {
  // The production build already contains the start page (see src/prerender.tsx).
  hydrateRoot(container, app);
} else {
  createRoot(container).render(app);
}
