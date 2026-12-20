import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Boxes, Building2, LayoutDashboard, CalendarDays, Inbox, LogOut, MapPin, Menu, ScanLine, Settings, Users, ArrowLeftRight, Sparkles, WifiOff } from 'lucide-react';
import { API_BASE, api, session, setUnauthorizedHandler, type SessionInfo } from './lib/api';
import { cachedSession, refreshSnapshot } from './lib/offlineData';
import { createQueue, idbStore, migrateLegacy } from './lib/offlineQueue';
import { useBranding } from './lib/branding';
import { BrandMark } from './pages/Branding';
import { AuthPage } from './pages/Auth';
import { Landing } from './pages/Landing';
import { DashboardPage } from './pages/Dashboard';
import { ScanPage, type ScanPreset } from './pages/Scan';
import { CalendarPage } from './pages/Calendar';
import type { Picked } from './pages/Pickers';
import { AssetsPage } from './pages/Assets';
import { BorrowersPage } from './pages/Borrowers';
import { LoansPage } from './pages/Loans';
import { AssistantPage } from './pages/Assistant';
import { LocationPage } from './pages/Location';
import { paymentReturn } from './pages/Billing';
import { RequestsPage } from './pages/Requests';
import { ReportsPage } from './pages/Reports';
import { SitesPage } from './pages/Sites';
import { SettingsPage } from './pages/Settings';

export type Route =
  | { page: 'panel' }
  | { page: 'escanear'; preset?: ScanPreset }
  | { page: 'reservas'; asset?: Picked }
  | { page: 'activos'; id?: string }
  | { page: 'personas'; id?: string }
  | { page: 'prestamos'; id?: string }
  | { page: 'solicitudes' }
  | { page: 'sedes' }
  | { page: 'ubicacion' }
  | { page: 'informes' }
  | { page: 'asistente' }
  | { page: 'ajustes' };

/** En el celular solo caben estas en la barra; las demás van en "Más". */
const MOBILE_MAIN: string[] = ['panel', 'escanear', 'prestamos', 'activos'];

/** El rol de solo consulta no ve estas. */
const OPERATORS: string[] = ['escanear', 'solicitudes', 'asistente', 'ubicacion'];

export const queue = createQueue();
const queueReady = migrateLegacy(localStorage, idbStore).then(queue.refresh).catch(() => {});

const NAV = [
  { page: 'panel', label: 'Panel', icon: LayoutDashboard },
  { page: 'escanear', label: 'Escanear', icon: ScanLine },
  { page: 'prestamos', label: 'Préstamos', icon: ArrowLeftRight },
  { page: 'reservas', label: 'Reservas', icon: CalendarDays },
  { page: 'solicitudes', label: 'Solicitudes', icon: Inbox },
  { page: 'activos', label: 'Activos', icon: Boxes },
  { page: 'personas', label: 'Personas', icon: Users },
  { page: 'sedes', label: 'Sedes', icon: Building2 },
  { page: 'ubicacion', label: 'Ubicación', icon: MapPin },
  { page: 'informes', label: 'Informes', icon: BarChart3 },
  { page: 'asistente', label: 'Asistente', icon: Sparkles },
  { page: 'ajustes', label: 'Ajustes', icon: Settings },
] as const;

export function App() {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [checking, setChecking] = useState(Boolean(session.token));
  // Acceso directo de la app instalada: /?escanear abre el escáner
  const [route, setRoute] = useState<Route>(() =>
    paymentReturn(location.search) ? { page: 'ajustes' } : location.search.includes('escanear') ? { page: 'escanear' } : { page: 'panel' }
  );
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

  // Solicitudes por responder: al entrar y cada minuto
  const [requests, setRequests] = useState(0);
  const countRequests = useCallback(() => void api<{ pending: number }>('/requests/pending-count').then((r) => setRequests(r.pending), () => {}), []);
  useEffect(() => {
    if (!userId || !canOperate || !online) return;
    countRequests();
    const t = setInterval(countRequests, 60_000);
    return () => clearInterval(t);
  }, [userId, canOperate, online, countRequests]);

  const can = useMemo(() => {
    const r = info?.user.role;
    return { manage: r === 'owner' || r === 'admin', operate: r !== 'consulta' };
  }, [info]);

  if (checking) return <div className="p-8 text-center text-slate-500">Cargando…</div>;
  if (!info) return <SignedOut onLogin={login} />;

  const leave = () => {
    if (pending && !confirm(`Hay ${pending} operación(es) sin enviar. Se guardan en este equipo y se envían cuando alguien de ${info.org.name} vuelva a entrar aquí. ¿Salir?`)) return;
    logout();
  };
  const go = (r: Route) => {
    setRoute(r);
    setMore(false);
    window.scrollTo(0, 0);
  };

  return (
    <div className="min-h-screen pb-20 md:pb-0 md:pl-56">
      <aside className="no-print safe-bottom fixed bottom-0 left-0 right-0 z-20 border-t border-slate-200 bg-white md:top-0 md:right-auto md:w-56 md:border-r md:border-t-0">
        <div className="hidden px-5 py-5 md:block">
          <BrandMark branding={info.org.branding} className="text-lg font-extrabold text-brand-700" />
          <div className="truncate text-xs text-slate-500">{info.org.name}</div>
        </div>
        <nav className="flex justify-around md:block md:space-y-1 md:px-3">
          {NAV.filter((n) => can.operate || !OPERATORS.includes(n.page)).map((n) => {
            const active = route.page === n.page;
            return (
              <button
                key={n.page}
                onClick={() => go({ page: n.page } as Route)}
                className={`${MOBILE_MAIN.includes(n.page) ? 'flex' : 'hidden md:flex'} flex-col items-center gap-0.5 rounded-lg px-2 py-2 text-[11px] font-medium md:w-full md:flex-row md:gap-3 md:px-3 md:text-sm ${
                  active ? 'text-brand-700 md:bg-brand-50' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <n.icon size={20} />
                {n.label}
                {n.page === 'solicitudes' && <Count n={requests} />}
              </button>
            );
          })}
          <button
            onClick={() => setMore(!more)}
            aria-expanded={more}
            className={`flex flex-col items-center gap-0.5 rounded-lg px-2 py-2 text-[11px] font-medium md:hidden ${!MOBILE_MAIN.includes(route.page) ? 'text-brand-700' : 'text-slate-600'}`}
          >
            <Menu size={20} /> Más <Count n={requests} />
          </button>
        </nav>
        {more && (
          <div className="absolute bottom-full right-0 left-0 grid grid-cols-3 gap-1 border-t border-slate-200 bg-white p-2 shadow-lg md:hidden">
            {NAV.filter((n) => !MOBILE_MAIN.includes(n.page) && (can.operate || !OPERATORS.includes(n.page))).map((n) => (
              <button key={n.page} onClick={() => go({ page: n.page } as Route)} className="flex flex-col items-center gap-1 rounded-lg p-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <n.icon size={20} /> {n.label} {n.page === 'solicitudes' && <Count n={requests} />}
              </button>
            ))}
          </div>
        )}
        <div className="absolute bottom-4 hidden w-full px-3 md:block">
          <div className="mb-2 truncate px-3 text-xs text-slate-500">{info.user.name}</div>
          <button onClick={leave} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">
            <LogOut size={18} /> Salir
          </button>
        </div>
      </aside>

      {(!online || pending > 0) && (
        <div className="no-print sticky top-0 z-10 flex items-center justify-center gap-2 bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-900">
          <WifiOff size={14} />
          {!online ? 'Sin conexión: los escaneos se guardan y se envían al volver internet.' : ''}
          {pending > 0 ? ` ${pending} operación(es) por sincronizar.` : ''}
        </div>
      )}

      <main className="mx-auto max-w-6xl p-4 md:p-8">
        {route.page === 'panel' && <DashboardPage go={go} />}
        {route.page === 'escanear' && <ScanPage org={info.org} canManage={can.manage} preset={route.preset} onQueued={() => setPending(queue.pending().length)} />}
        {route.page === 'prestamos' && <LoansPage id={route.id} go={go} can={can} />}
        {route.page === 'reservas' && <CalendarPage go={go} can={can} asset={route.asset} />}
        {route.page === 'activos' && <AssetsPage id={route.id} go={go} can={can} />}
        {route.page === 'personas' && <BorrowersPage id={route.id} go={go} can={can} org={info.org} />}
        {route.page === 'solicitudes' && <RequestsPage go={go} can={can} onChange={countRequests} />}
        {route.page === 'sedes' && <SitesPage go={go} can={can} />}
        {route.page === 'ubicacion' && <LocationPage go={go} can={can} />}
        {route.page === 'informes' && <ReportsPage go={go} can={can} />}
        {route.page === 'asistente' && <AssistantPage />}
        {route.page === 'ajustes' && <SettingsPage info={info} onChange={login} onLogout={leave} />}
      </main>
    </div>
  );
}

const Count = ({ n }: { n: number }) => (n ? <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white md:ml-auto" aria-label={`${n} por responder`}>{n}</span> : null);

/** Sin sesión: la página principal en la raíz del sitio de Kustodia; la entrada directa en un dominio propio o en la app nativa. */
function SignedOut({ onLogin }: { onLogin: Parameters<typeof AuthPage>[0]['onLogin'] }) {
  const home = window.location.pathname === '/' && !API_BASE;
  const [own, setOwn] = useState<boolean | null>(home ? null : true);
  useEffect(() => {
    if (home) api<{ orgName: string | null }>('/branding').then((b) => setOwn(Boolean(b.orgName)), () => setOwn(false));
  }, [home]);
  if (own === null) return null;
  return own || !home ? <AuthPage onLogin={onLogin} /> : <Landing />;
}
