import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, LayoutDashboard, LogOut, ScanLine, Settings, Users, ArrowLeftRight, WifiOff } from 'lucide-react';
import { api, session, setUnauthorizedHandler, type SessionInfo } from './lib/api';
import { createQueue } from './lib/offlineQueue';
import { AuthPage } from './pages/Auth';
import { DashboardPage } from './pages/Dashboard';
import { ScanPage } from './pages/Scan';
import { AssetsPage } from './pages/Assets';
import { BorrowersPage } from './pages/Borrowers';
import { LoansPage } from './pages/Loans';
import { SettingsPage } from './pages/Settings';

export type Route =
  | { page: 'panel' }
  | { page: 'escanear' }
  | { page: 'activos'; id?: string }
  | { page: 'personas'; id?: string }
  | { page: 'prestamos' }
  | { page: 'ajustes' };

export const queue = createQueue(localStorage);

const NAV = [
  { page: 'panel', label: 'Panel', icon: LayoutDashboard },
  { page: 'escanear', label: 'Escanear', icon: ScanLine },
  { page: 'prestamos', label: 'Préstamos', icon: ArrowLeftRight },
  { page: 'activos', label: 'Activos', icon: Boxes },
  { page: 'personas', label: 'Personas', icon: Users },
  { page: 'ajustes', label: 'Ajustes', icon: Settings },
] as const;

export function App() {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [checking, setChecking] = useState(Boolean(session.token));
  // Acceso directo de la app instalada: /?escanear abre el escáner
  const [route, setRoute] = useState<Route>(() => (location.search.includes('escanear') ? { page: 'escanear' } : { page: 'panel' }));
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(queue.pending().length);

  const logout = useCallback(() => {
    session.clear();
    setInfo(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!session.token) return;
    api<SessionInfo>('/auth/me')
      .then(setInfo)
      .catch((e) => e.status === 401 && logout())
      .finally(() => setChecking(false));
  }, [logout]);

  // Sincroniza la cola del escáner al recuperar conexión y cada 30 s
  const sync = useCallback(async () => {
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
  }, [sync, info]);

  const can = useMemo(() => {
    const r = info?.user.role;
    return { manage: r === 'owner' || r === 'admin', operate: r !== 'consulta' };
  }, [info]);

  if (checking) return <div className="p-8 text-center text-slate-500">Cargando…</div>;
  if (!info) return <AuthPage onLogin={setInfo} />;

  const go = (r: Route) => {
    setRoute(r);
    window.scrollTo(0, 0);
  };

  return (
    <div className="min-h-screen pb-20 md:pb-0 md:pl-56">
      <aside className="no-print fixed bottom-0 left-0 right-0 z-20 border-t border-slate-200 bg-white md:top-0 md:right-auto md:w-56 md:border-r md:border-t-0">
        <div className="hidden px-5 py-5 md:block">
          <div className="text-lg font-extrabold text-brand-700">Kustodia</div>
          <div className="truncate text-xs text-slate-500">{info.org.name}</div>
        </div>
        <nav className="flex justify-around md:block md:space-y-1 md:px-3">
          {NAV.filter((n) => n.page !== 'escanear' || can.operate).map((n) => {
            const active = route.page === n.page;
            return (
              <button
                key={n.page}
                onClick={() => go({ page: n.page } as Route)}
                className={`flex flex-col items-center gap-0.5 rounded-lg px-2 py-2 text-[11px] font-medium md:w-full md:flex-row md:gap-3 md:px-3 md:text-sm ${
                  active ? 'text-brand-700 md:bg-brand-50' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <n.icon size={20} />
                {n.label}
              </button>
            );
          })}
        </nav>
        <div className="absolute bottom-4 hidden w-full px-3 md:block">
          <div className="mb-2 truncate px-3 text-xs text-slate-500">{info.user.name}</div>
          <button onClick={logout} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">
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
        {route.page === 'escanear' && <ScanPage org={info.org} onQueued={() => setPending(queue.pending().length)} />}
        {route.page === 'prestamos' && <LoansPage go={go} />}
        {route.page === 'activos' && <AssetsPage id={route.id} go={go} can={can} />}
        {route.page === 'personas' && <BorrowersPage id={route.id} go={go} can={can} org={info.org} />}
        {route.page === 'ajustes' && <SettingsPage info={info} onChange={setInfo} onLogout={logout} />}
      </main>
    </div>
  );
}
