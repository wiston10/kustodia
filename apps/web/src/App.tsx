import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE, api, session, setUnauthorizedHandler, type SessionInfo } from './lib/api';
import { cachedSession, refreshSnapshot } from './lib/offlineData';
import { createQueue, idbStore, migrateLegacy } from './lib/offlineQueue';
import { useBranding } from './lib/branding';
import { AuthPage } from './pages/Auth';
import { paymentReturn } from './lib/paymentReturn';
import { parseRoute, routePath, type Route } from './lib/router';
import { PlanProvider } from './lib/plan';
import { PageLoading, lazyPage } from './lib/lazyPage';

export type { Route } from './lib/router';

const loadShell = () => import('./Shell').then((m) => m.Shell);
const Shell = lazyPage(loadShell);
const Landing = lazyPage(() => import('./pages/Landing').then((m) => m.Landing));
// Con sesión guardada la app se va bajando mientras se comprueba, para no esperar dos veces
if (session.token) loadShell().catch(() => {});

export const queue = createQueue();
const queueReady = migrateLegacy(localStorage, idbStore).then(queue.refresh).catch(() => {});

export function App() {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [checking, setChecking] = useState(Boolean(session.token));
  // La pantalla sale de la dirección (/activos/123); /?escanear y /?pago=… se respetan (ver lib/router.ts)
  const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname, location.search));
  const [online, setOnline] = useState(navigator.onLine);
  const [more, setMore] = useState(false);
  const [pending, setPending] = useState(0);
  const userId = info?.user.id;
  useBranding(info?.org.branding);

  const logout = useCallback(() => {
    session.clear();
    queue.setOrg(undefined);
    cachedSession.clear();
    setInfo(null);
  }, []);

  const login = useCallback((s: SessionInfo) => {
    queue.setOrg(s.org.id);
    cachedSession.set(s);
    setInfo(s);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!session.token) return;
    api<SessionInfo>('/auth/me')
      .then(login)
      .catch((e) => {
        if (e.status === 401) return logout();
        // Sin internet (o con el servidor caído): se abre con la última sesión conocida, directo al escáner.
        const last = cachedSession.get();
        if (!last) return;
        login(last);
        if (last.user.role !== 'consulta') setRoute((r) => (r.page === 'panel' ? { page: 'escanear' } : r));
      })
      .finally(() => setChecking(false));
  }, [login, logout]);

  // Atrás y Adelante del navegador (y el gesto de volver del celular)
  useEffect(() => {
    const onPop = (e: PopStateEvent) => setRoute((e.state as { route?: Route } | null)?.route ?? parseRoute(location.pathname, location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // La dirección siempre refleja la pantalla. Con ?pago= se deja quieta: la página de plan la lee y la limpia.
  useEffect(() => {
    if (!userId || paymentReturn(location.search)) return;
    if (location.pathname + location.search !== routePath(route)) history.replaceState({ route }, '', routePath(route));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Sincroniza la cola del escáner al recuperar conexión y cada 30 s
  const sync = useCallback(async () => {
    await queueReady;
    setPending(queue.pending().length);
    if (!session.token || !navigator.onLine || !queue.pending().length) return;
    try {
      await queue.flush(async (operations) => (await api('/loans/sync', { body: { operations } })).results);
    } catch {
      /* sin conexión: se reintenta luego */
    }
    setPending(queue.pending().length);
  }, []);

  useEffect(() => {
    const up = () => (setOnline(true), sync());
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const t = setInterval(sync, 30_000);
    sync();
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      clearInterval(t);
    };
  }, [sync, userId]);

  // Copia para escanear sin internet: al entrar, al volver la conexión, tras sincronizar y cada 5 minutos
  const canOperate = info?.user.role !== 'consulta';
  useEffect(() => {
    if (!userId || !canOperate || !online || pending) return;
    const pull = () => refreshSnapshot().catch(() => {});
    pull();
    const t = setInterval(pull, 300_000);
    return () => clearInterval(t);
  }, [userId, canOperate, online, pending]);

  const can = useMemo(() => {
    const r = info?.user.role;
    return { manage: r === 'owner' || r === 'admin', operate: r !== 'consulta' };
  }, [info]);

  if (checking) return <PageLoading />;
  if (!info) return <SignedOut onLogin={login} />;
  return (
    <Suspense fallback={<PageLoading />}>
      <PlanProvider version={info} orgId={info.org.id}>
        <Shell info={info} route={route} setRoute={setRoute} login={login} logout={logout} online={online} pending={pending} setPending={setPending} can={can} more={more} setMore={setMore} />
      </PlanProvider>
    </Suspense>
  );
}

/** Sin sesión: la página principal en la raíz del sitio de Kustodia; la entrada directa en un dominio propio o en la app nativa. */
function SignedOut({ onLogin }: { onLogin: Parameters<typeof AuthPage>[0]['onLogin'] }) {
  const home = window.location.pathname === '/' && !API_BASE;
  const [own, setOwn] = useState<boolean | null>(home ? null : true);
  useEffect(() => {
    if (home) api<{ orgName: string | null }>('/branding').then((b) => setOwn(Boolean(b.orgName)), () => setOwn(false));
  }, [home]);
  if (own === null) return <PageLoading />;
  return own || !home ? <AuthPage onLogin={onLogin} /> : <Suspense fallback={<PageLoading />}><Landing /></Suspense>;
}
