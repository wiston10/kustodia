import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { KioskApp } from './pages/Kiosk';
import { PlatformApp } from './pages/Platform';
import { PublicPolicy } from './pages/Privacy';
import { PortalApp } from './pages/Portal';
import { API_BASE } from './lib/api';
import { DialogHost, Toaster } from './ui';
import './index.css';

const path = window.location.pathname;
const root = path.startsWith('/plataforma') ? <PlatformApp /> : path.startsWith('/privacidad/') ? <PublicPolicy slug={decodeURIComponent(path.split('/')[2] ?? '')} /> : path.startsWith('/portal/') ? <PortalApp slug={decodeURIComponent(path.split('/')[2] ?? '')} /> : path.startsWith('/kiosco') ? <KioskApp /> : <App />;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {root}
    <DialogHost />
    <Toaster />
  </StrictMode>
);

// App instalable (PWA): el service worker solo se registra en producción, y no en la app nativa, para no estorbar en desarrollo.
if (import.meta.env.PROD && !API_BASE && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
