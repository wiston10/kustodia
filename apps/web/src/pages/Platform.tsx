import { useCallback, useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { Alert, Button, Card, Field, inputCls } from '../ui';
import { API_BASE } from '../lib/api';
import { DynamicCodeField, useDynamicCode } from '../lib/security';

/** Consola del super admin en /plataforma. Usa su propia sesión, separada de la de las organizaciones. */
const TOKEN_KEY = 'kustodia.platformToken';
const PLANS = ['gratis', 'basico', 'pro', 'empresarial'] as const;

interface PlatformOrg {
  id: string;
  name: string;
  sector: string;
  plan: (typeof PLANS)[number];
  assetLimit: number;
  isActive: boolean;
  createdAt: string;
  users: number;
  assets: number;
  openLoans: number;
  ownerEmail: string | null;
  billingStatus: 'ninguna' | 'prueba' | 'activa' | 'cancelada';
  planUntil: string | null;
  customDomain: string | null;
}

async function call<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(`${API_BASE}/api/v1/platform${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) localStorage.removeItem(TOKEN_KEY);
    throw Object.assign(new Error(data?.message ?? `Error ${res.status}`), { status: res.status });
  }
  return data as T;
}

export function PlatformApp() {
  const [admin, setAdmin] = useState<{ name: string } | null>(null);
  const [checking, setChecking] = useState(Boolean(localStorage.getItem(TOKEN_KEY)));

  useEffect(() => {
    if (!localStorage.getItem(TOKEN_KEY)) return;
    call<{ admin: { name: string } }>('/me')
      .then((r) => setAdmin(r.admin))
      .catch(() => localStorage.removeItem(TOKEN_KEY))
      .finally(() => setChecking(false));
  }, []);

  const logout = () => (localStorage.removeItem(TOKEN_KEY), setAdmin(null));

  if (checking) return <div className="p-8 text-center text-slate-500">Cargando…</div>;
  if (!admin) return <PlatformLogin onLogin={setAdmin} />;
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <div className="text-lg font-extrabold text-brand-700">Kustodia · Admin</div>
          <div className="text-xs text-slate-500">{admin.name}</div>
        </div>
        <Button variant="ghost" onClick={logout}>
          <LogOut size={16} /> Salir
        </Button>
      </div>
      <Organizations onUnauthorized={logout} />
    </div>
  );
}

function PlatformLogin({ onLogin }: { onLogin: (a: { name: string }) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dynamic = useDynamicCode();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ token: string; admin: { name: string } }>('/login', { body: { email, password, ...dynamic.fields() } });
      localStorage.setItem(TOKEN_KEY, r.token);
      onLogin(r.admin);
    } catch (err) {
      setError((err as Error).message);
      dynamic.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 text-xl font-extrabold text-brand-700">Kustodia · Plataforma</h1>
        <p className="mb-4 text-sm text-slate-500">Acceso solo para super administradores.</p>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Correo">
            <input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Contraseña">
            <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <DynamicCodeField state={dynamic} />
          {error && <Alert>{error}</Alert>}
          <Button className="w-full" disabled={busy}>
            Entrar
          </Button>
        </form>
      </Card>
    </div>
  );
}

function Organizations({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [orgs, setOrgs] = useState<PlatformOrg[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    call<PlatformOrg[]>('/organizations')
      .then(setOrgs)
      .catch((e) => (e.status === 401 ? onUnauthorized() : setError(e.message)));
  }, [onUnauthorized]);
  useEffect(load, [load]);

  async function update(id: string, patch: Partial<Pick<PlatformOrg, 'plan' | 'assetLimit' | 'isActive'>> & { customDomain?: string }) {
    setError(null);
    try {
      await call(`/organizations/${id}`, { method: 'PATCH', body: patch });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!orgs) return error ? <Alert>{error}</Alert> : <div className="text-slate-500">Cargando…</div>;
  const active = orgs.filter((o) => o.isActive).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Card><div className="text-xs text-slate-500">Organizaciones</div><div className="text-2xl font-bold">{orgs.length}</div></Card>
        <Card><div className="text-xs text-slate-500">Activas</div><div className="text-2xl font-bold">{active}</div></Card>
        <Card><div className="text-xs text-slate-500">Activos registrados</div><div className="text-2xl font-bold">{orgs.reduce((s, o) => s + o.assets, 0)}</div></Card>
      </div>
      {error && <Alert>{error}</Alert>}
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="p-3">Organización</th>
              <th className="p-3">Sector</th>
              <th className="p-3">Uso</th>
              <th className="p-3">Plan</th>
              <th className="p-3">Límite</th>
              <th className="p-3">Estado</th>
            </tr>
          </thead>
          <tbody>
            {orgs.map((o) => (
              <tr key={o.id} className="border-t border-slate-100">
                <td className="p-3">
                  <div className="font-semibold">{o.name}</div>
                  <div className="text-xs text-slate-500">{o.ownerEmail ?? 'sin dueño'} · {new Date(o.createdAt).toLocaleDateString()}</div>
                  <button
                    className="text-xs text-brand-700 underline"
                    onClick={() => {
                      const d = prompt('Dominio propio. Antes apúntalo a este servidor con su certificado. Déjalo vacío para quitarlo.', o.customDomain ?? '');
                      if (d !== null) update(o.id, { customDomain: d });
                    }}
                  >
                    {o.customDomain ?? 'Dominio propio'}
                  </button>
                </td>
                <td className="p-3 capitalize">{o.sector}</td>
                <td className="p-3 text-xs">{o.users} usuarios · {o.assets} activos · {o.openLoans} préstamos abiertos</td>
                <td className="p-3">
                  <select className={inputCls} value={o.plan} onChange={(e) => update(o.id, { plan: e.target.value as PlatformOrg['plan'] })}>
                    {PLANS.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  {o.planUntil && (
                    <div className="mt-1 text-xs text-slate-500">
                      {{ ninguna: '', prueba: 'Prueba', activa: 'Pagado', cancelada: 'Cancelado' }[o.billingStatus]} hasta {new Date(o.planUntil).toLocaleDateString()}
                    </div>
                  )}
                </td>
                <td className="p-3">
                  <input
                    className={`${inputCls} w-24`}
                    type="number"
                    min={0}
                    defaultValue={o.assetLimit}
                    onBlur={(e) => Number(e.target.value) !== o.assetLimit && update(o.id, { assetLimit: Number(e.target.value) })}
                  />
                </td>
                <td className="p-3">
                  <Button variant={o.isActive ? 'secondary' : 'primary'} onClick={() => update(o.id, { isActive: !o.isActive })}>
                    {o.isActive ? 'Suspender' : 'Reactivar'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
