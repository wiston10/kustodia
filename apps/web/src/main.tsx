import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { API_BASE } from './lib/api';
import { PageLoading, lazyPage } from './lib/lazyPage';
import { DialogHost, Toaster } from './ui';
import './index.css';

const KioskApp = lazyPage(() => import('./pages/Kiosk').then((m) => m.KioskApp));
const PlatformApp = lazyPage(() => import('./pages/Platform').then((m) => m.PlatformApp));
const PublicPolicy = lazyPage(() => import('./pages/Privacy').then((m) => m.PublicPolicy));
const PortalApp = lazyPage(() => import('./pages/Portal').then((m) => m.PortalApp));

const path = window.location.pathname;
const root = path.startsWith('/plataforma') ? <PlatformApp /> : path.startsWith('/privacidad/') ? <PublicPolicy slug={decodeURIComponent(path.split('/')[2] ?? '')} /> : path.startsWith('/portal/') ? <PortalApp slug={decodeURIComponent(path.split('/')[2] ?? '')} /> : path.startsWith('/kiosco') ? <KioskApp /> : <App />;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<PageLoading />}>{root}</Suspense>
    <DialogHost />
    <Toaster />
  </StrictMode>
);

// App instalable (PWA): el service worker solo se registra en producción, y no en la app nativa, para no estorbar en desarrollo.
if (import.meta.env.PROD && !API_BASE && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
