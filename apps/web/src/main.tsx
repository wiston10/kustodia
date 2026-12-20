import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { KioskApp } from './pages/Kiosk';
import { PlatformApp } from './pages/Platform';
import { PortalApp } from './pages/Portal';
import './index.css';

const path = window.location.pathname;
const root = path.startsWith('/plataforma') ? <PlatformApp /> : path.startsWith('/portal/') ? <PortalApp slug={decodeURIComponent(path.split('/')[2] ?? '')} /> : path.startsWith('/kiosco') ? <KioskApp /> : <App />;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {root}
  </StrictMode>
);

// App instalable (PWA): el service worker solo se registra en producción para no estorbar en desarrollo.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
