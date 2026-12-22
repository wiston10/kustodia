import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BarChart3, Boxes, Building2, LayoutDashboard, CalendarDays, Inbox, ListChecks, Lock, LogOut, MapPin, Menu, ScanLine, Settings, Users, ArrowLeftRight, Siren, Sparkles, WifiOff, type LucideIcon } from 'lucide-react';
import type { Feature } from '@kustodia/shared';
import { API_BASE, api, session, setUnauthorizedHandler, type SessionInfo } from './lib/api';
import { cachedSession, refreshSnapshot } from './lib/offlineData';
import { createQueue, idbStore, migrateLegacy } from './lib/offlineQueue';
import { useBranding } from './lib/branding';
import { BrandMark } from './pages/Branding';
import { AuthPage } from './pages/Auth';
import { Landing } from './pages/Landing';
import { DashboardPage } from './pages/Dashboard';
import { OperationsPage } from './pages/Operations';
import { IncidentsPage } from './pages/Incidents';
import { ScanPage } from './pages/Scan';
import { CalendarPage } from './pages/Calendar';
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
import { parseRoute, routePath, samePath, type Page, type Route } from './lib/router';
import { PlanProvider, setPlanNavigator, usePlan } from './lib/plan';
import { LockedSection, confirmDialog } from './ui';

export type { Route } from './lib/router';

/** En el celular solo caben estas en la barra; las demás van en "Más". */
const MOBILE_MAIN: Page[] = ['panel', 'escanear', 'prestamos', 'activos'];

/** El rol de solo consulta no ve estas. */
const OPERATORS: Page[] = ['escanear', 'solicitudes', 'asistente', 'ubicacion'];

export const queue = createQueue();
const queueReady = migrateLegacy(localStorage, idbStore).then(queue.refresh).catch(() => {});

interface NavItem {
  page: Page;
  label: string;
  icon: LucideIcon;
  /** Sección del plan que abre la pantalla; sin ella, el menú muestra un candado. */
  feature?: Feature;
}
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Operación',
    items: [
      { page: 'panel', label: 'Panel', icon: LayoutDashboard },
      { page: 'operaciones', label: 'Operaciones', icon: ListChecks },
      { page: 'escanear', label: 'Escanear', icon: ScanLine },
      { page: 'prestamos', label: 'Préstamos', icon: ArrowLeftRight },
      { page: 'reservas', label: 'Calendario', icon: CalendarDays },
      { page: 'solicitudes', label: 'Solicitudes', icon: Inbox, feature: 'solicitudes' },
      { page: 'incidencias', label: 'Incidencias', icon: Siren, feature: 'incidencias' },
    ],
  },
  {
    label: 'Inventario',
    items: [
      { page: 'activos', label: 'Activos', icon: Boxes },
      { page: 'personas', label: 'Personas', icon: Users },
      { page: 'sedes', label: 'Sedes', icon: Building2 },
      { page: 'ubicacion', label: 'Ubicación', icon: MapPin, feature: 'ubicacion' },
    ],
  },
  {
    label: 'Análisis',
    items: [
      { page: 'informes', label: 'Informes', icon: BarChart3, feature: 'informes_exportacion' },
      { page: 'asistente', label: 'Asistente', icon: Sparkles, feature: 'asistente' },
    ],
  },
  { label: 'Administración', items: [{ page: 'ajustes', label: 'Ajustes', icon: Settings }] },
];
const NAV = NAV_GROUPS.flatMap((g) => g.items);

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

  if (checking) return <div className="p-8 text-center text-ink-subtle">Cargando…</div>;
  if (!info) return <SignedOut onLogin={login} />;
  return (
    <PlanProvider version={info} orgId={info.org.id}>
      <Shell info={info} route={route} setRoute={setRoute} login={login} logout={logout} online={online} pending={pending} setPending={setPending} can={can} more={more} setMore={setMore} />
    </PlanProvider>
  );
}

interface ShellProps {
  info: SessionInfo;
  route: Route;
  setRoute: (r: Route) => void;
  login: (s: SessionInfo) => void;
  logout: () => void;
  online: boolean;
  pending: number;
  setPending: (n: number) => void;
  can: { manage: boolean; operate: boolean };
  more: boolean;
  setMore: (v: boolean) => void;
}

function Shell({ info, route, setRoute, login, logout, online, pending, setPending, can, more, setMore }: ShellProps) {
  const { has } = usePlan();
  const userId = info.user.id;
  const canOperate = can.operate;
  // Solicitudes por responder: al entrar y cada minuto (solo si el plan las incluye)
  const [requests, setRequests] = useState(0);
  const withRequests = has('solicitudes');
  const countRequests = useCallback(() => void api<{ pending: number }>('/requests/pending-count').then((r) => setRequests(r.pending), () => {}), []);
  useEffect(() => {
    if (!canOperate || !online || !withRequests) return setRequests(0);
    countRequests();
    const t = setInterval(countRequests, 60_000);
    return () => clearInterval(t);
  }, [userId, canOperate, online, withRequests, countRequests]);

  const leave = async () => {
    if (
      pending &&
      !(await confirmDialog({
        title: '¿Salir con operaciones sin enviar?',
        description: `Hay ${pending} operación(es) sin enviar. Se guardan en este equipo y se envían cuando alguien de ${info.org.name} vuelva a entrar aquí.`,
        confirmLabel: 'Salir',
      }))
    )
      return;
    logout();
  };
  const go = (r: Route) => {
    if (samePath(r, route)) history.replaceState({ route: r }, '', routePath(r));
    else history.pushState({ route: r }, '', routePath(r));
    setRoute(r);
    setMore(false);
    window.scrollTo(0, 0);
  };
  setPlanNavigator(go);
  const visible = (n: NavItem) => can.operate || !OPERATORS.includes(n.page);
  const locked = (n: NavItem) => Boolean(n.feature && !has(n.feature));
  /** La pantalla, o la explicación con candado si el plan no la incluye (sin pantalla de error). */
  const gated = (page: Page, el: ReactNode) => {
    const n = NAV.find((x) => x.page === page);
    return n && locked(n) ? <LockedSection feature={n.feature!} title={n.label} manage={can.manage} /> : el;
  };

  return (
    <div className="min-h-screen pb-20 md:pb-0 md:pl-60 print-plain">
      <a href="#contenido" className="sr-only z-50 rounded-control bg-surface px-3 py-2 font-semibold text-brand-800 shadow-raised focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Saltar al contenido
      </a>

      {/* Menú lateral (computador): fondo petróleo derivado del color de la marca */}
      <aside className="no-print safe-bottom fixed inset-y-0 left-0 z-20 hidden w-60 flex-col bg-brand-950 text-white md:flex" aria-label="Menú principal">
        <div className="px-5 pb-4 pt-5">
          <BrandMark branding={info.org.branding} className="text-lg font-extrabold text-white" />
          <div className="truncate text-xs text-white/70">{info.org.name}</div>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-4">
          {NAV_GROUPS.map((g) => {
            const items = g.items.filter(visible);
            if (!items.length) return null;
            return (
              <div key={g.label}>
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/60">{g.label}</div>
                <ul className="space-y-0.5">
                  {items.map((n) => {
                    const active = route.page === n.page;
                    return (
                      <li key={n.page}>
                        <a
                          href={routePath({ page: n.page } as Route)}
                          aria-current={active ? 'page' : undefined}
                          onClick={(e) => (e.preventDefault(), go({ page: n.page } as Route))}
                          className={`flex items-center gap-3 rounded-control px-3 py-2 text-sm font-medium transition ${
                            active ? 'bg-white/12 text-white shadow-[inset_3px_0_0_var(--color-brand-600)]' : 'text-white/80 hover:bg-white/8 hover:text-white'
                          }`}
                        >
                          <n.icon size={18} aria-hidden />
                          {n.label}
                          {locked(n) ? <Lock size={14} className="ml-auto text-white/60" aria-label="No incluido en tu plan" /> : n.page === 'solicitudes' && <Count n={requests} />}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="border-t border-white/10 p-3">
          <div className="mb-1 flex items-center gap-2 px-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-bold" aria-hidden>
              {initials(info.user.name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{info.user.name}</span>
              <span className="block truncate text-xs text-white/60">{info.user.email}</span>
            </span>
          </div>
          <button onClick={leave} className="flex w-full items-center gap-3 rounded-control px-3 py-2 text-sm text-white/80 hover:bg-white/8 hover:text-white">
            <LogOut size={18} aria-hidden /> Salir
          </button>
        </div>
      </aside>

      {/* Barra inferior (celular) */}
      <nav className="no-print safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface md:hidden" aria-label="Menú principal">
        <div className="flex justify-around">
          {NAV.filter((n) => MOBILE_MAIN.includes(n.page) && visible(n)).map((n) => {
            const active = route.page === n.page;
            return (
              <a
                key={n.page}
                href={routePath({ page: n.page } as Route)}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => (e.preventDefault(), go({ page: n.page } as Route))}
                className={`flex flex-1 flex-col items-center gap-0.5 px-2 py-2 text-[11px] font-medium ${active ? 'text-brand-700' : 'text-ink-muted'}`}
              >
                <n.icon size={20} aria-hidden />
                {n.label}
              </a>
            );
          })}
          <button
            onClick={() => setMore(!more)}
            aria-expanded={more}
            aria-controls="menu-mas"
            className={`flex flex-1 flex-col items-center gap-0.5 px-2 py-2 text-[11px] font-medium ${!MOBILE_MAIN.includes(route.page) ? 'text-brand-700' : 'text-ink-muted'}`}
          >
            <Menu size={20} aria-hidden /> Más <Count n={requests} />
          </button>
        </div>
        {more && (
          <div id="menu-mas" className="absolute inset-x-0 bottom-full max-h-[70vh] space-y-3 overflow-y-auto border-t border-line bg-surface p-3 shadow-overlay">
            {NAV_GROUPS.map((g) => {
              const items = g.items.filter((n) => !MOBILE_MAIN.includes(n.page) && visible(n));
              if (!items.length) return null;
              return (
                <div key={g.label}>
                  <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">{g.label}</div>
                  <div className="grid grid-cols-3 gap-1">
                    {items.map((n) => (
                      <a
                        key={n.page}
                        href={routePath({ page: n.page } as Route)}
                        aria-current={route.page === n.page ? 'page' : undefined}
                        onClick={(e) => (e.preventDefault(), go({ page: n.page } as Route))}
                        className={`flex flex-col items-center gap-1 rounded-control p-3 text-xs font-medium hover:bg-surface-muted ${route.page === n.page ? 'bg-brand-50 text-brand-800' : 'text-ink'}`}
                      >
                        <n.icon size={20} aria-hidden /> {n.label}{' '}
                        {locked(n) ? <Lock size={12} className="text-ink-subtle" aria-label="No incluido en tu plan" /> : n.page === 'solicitudes' && <Count n={requests} />}
                      </a>
                    ))}
                  </div>
                </div>
              );
            })}
            <button onClick={leave} className="flex w-full items-center justify-center gap-2 rounded-control border border-line p-2.5 text-sm font-medium text-ink-muted">
              <LogOut size={16} aria-hidden /> Salir ({info.user.name})
            </button>
          </div>
        )}
      </nav>

      {(!online || pending > 0) && (
        <div role="status" className="no-print sticky top-0 z-10 flex items-center justify-center gap-2 bg-warning-100 px-3 py-1.5 text-xs font-medium text-warning-700">
          <WifiOff size={14} aria-hidden />
          {!online ? 'Sin conexión: los escaneos se guardan y se envían al volver internet.' : ''}
          {pending > 0 ? ` ${pending} operación(es) por sincronizar.` : ''}
        </div>
      )}

      <main id="contenido" tabIndex={-1} className="mx-auto max-w-6xl p-4 outline-none md:p-8">
        {route.page === 'panel' && <DashboardPage go={go} can={can} />}
        {route.page === 'operaciones' && <OperationsPage go={go} can={can} />}
        {route.page === 'escanear' && <ScanPage org={info.org} canManage={can.manage} preset={route.preset} onQueued={() => setPending(queue.pending().length)} />}
        {route.page === 'prestamos' && <LoansPage id={route.id} go={go} can={can} />}
        {route.page === 'reservas' && <CalendarPage go={go} can={can} asset={route.asset} />}
        {route.page === 'activos' && <AssetsPage id={route.id} warranty={route.warranty} go={go} can={can} />}
        {route.page === 'personas' && <BorrowersPage id={route.id} go={go} can={can} org={info.org} />}
        {route.page === 'incidencias' && gated('incidencias', <IncidentsPage id={route.id} go={go} can={can} />)}
        {route.page === 'solicitudes' && gated('solicitudes', <RequestsPage go={go} can={can} onChange={countRequests} />)}
        {route.page === 'sedes' && <SitesPage go={go} can={can} />}
        {route.page === 'ubicacion' && gated('ubicacion', <LocationPage go={go} can={can} />)}
        {route.page === 'informes' && gated('informes', <ReportsPage go={go} can={can} />)}
        {route.page === 'asistente' && gated('asistente', <AssistantPage go={go} />)}
        {route.page === 'ajustes' && <SettingsPage info={info} section={route.section} go={go} onChange={login} onLogout={leave} />}
      </main>
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

const Count = ({ n }: { n: number }) =>
  n ? (
    <span className="ml-auto rounded-full bg-danger-600 px-1.5 text-[10px] font-bold text-white" aria-label={`${n} por responder`}>
      {n}
    </span>
  ) : null;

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
