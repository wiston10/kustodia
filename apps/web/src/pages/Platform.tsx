import { Fragment, useCallback, useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import {
  BILLING_ACTION_LABEL, FEATURE_LABEL, NEAR_LIMIT, OVERRIDE_LABEL, PLAN_LABEL, RENEWAL_DAYS, TRIAL_ENDING_DAYS,
  type BillingChange, type CommercialOrg, type CommercialSummary, type EntitlementOverride, type Feature, type OverrideKind } from '@kustodia/shared';
import { Alert, Button, Card, Field, inputCls, confirmDialog, promptDialog } from '../ui';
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
  const [changes, setChanges] = useState(0);

  if (checking) return <div className="p-8 text-center text-slate-500">Cargando…</div>;
  if (!admin) return <PlatformLogin onLogin={setAdmin} />;
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <div className="text-lg font-extrabold text-brand-700">Kustodia · Admin</div>
          <div className="text-xs text-slate-500">{admin.name}</div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            onClick={async () => {
              if (!(await confirmDialog('¿Cerrar tu sesión de super admin en todos los equipos, incluido este?'))) return;
              await call('/logout-all', { body: {} }).catch(() => {});
              logout();
            }}
          >
            Cerrar todas mis sesiones
          </Button>
          <Button variant="ghost" onClick={logout}>
            <LogOut size={16} /> Salir
          </Button>
        </div>
      </div>
      <Commercial refresh={changes} />
      <Organizations onUnauthorized={logout} onChanged={() => setChanges((n) => n + 1)} />
      <BillingChanges refresh={changes} />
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

function Organizations({ onUnauthorized, onChanged }: { onUnauthorized: () => void; onChanged: () => void }) {
  const [orgs, setOrgs] = useState<PlatformOrg[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      call<PlatformOrg[]>('/organizations')
        .then(setOrgs)
        .catch((e) => (e.status === 401 ? onUnauthorized() : setError(e.message))),
    [onUnauthorized]
  );
  useEffect(() => void load(), [load]);
  /** Tras un cambio: datos nuevos, campos con su valor nuevo y registro comercial al día. */
  const refresh = async () => {
    await load();
    setVersion((v) => v + 1);
    onChanged();
  };

  const [open, setOpen] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  /** Todo cambio manual pide el motivo: queda en el registro comercial con el antes y el después. */
  async function update(id: string, patch: Partial<Pick<PlatformOrg, 'plan' | 'assetLimit' | 'isActive'>> & { customDomain?: string }) {
    setError(null);
    const r = await promptDialog({
      title: 'Motivo del cambio',
      description: 'Queda en el registro comercial con el antes y el después.',
      fields: [{ name: 'reason', label: 'Motivo', type: 'textarea', required: true, minLength: 5 }],
      confirmLabel: 'Guardar cambio',
    });
    const reason = r?.reason;
    if (!reason) return setVersion((v) => v + 1); // cancelado: los campos vuelven a su valor
    try {
      await call(`/organizations/${id}`, { method: 'PATCH', body: { ...patch, reason } });
    } catch (e) {
      setError((e as Error).message);
    }
    await refresh();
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
              <Fragment key={`${o.id}-${version}`}>
              <tr className="border-t border-slate-100">
                <td className="p-3">
                  <div className="font-semibold">{o.name}</div>
                  <div className="text-xs text-slate-500">{o.ownerEmail ?? 'sin dueño'} · {new Date(o.createdAt).toLocaleDateString()}</div>
                  <button
                    className="text-xs text-brand-700 underline"
                    onClick={async () => {
                      const r = await promptDialog({
                        title: `Dominio propio de ${o.name}`,
                        description: 'Antes apúntalo a este servidor con su certificado. Déjalo vacío para quitarlo.',
                        fields: [{ name: 'domain', label: 'Dominio', defaultValue: o.customDomain ?? '', placeholder: 'prestamos.colegio.edu.co' }],
                      });
                      if (r) update(o.id, { customDomain: r.domain });
                    }}
                  >
                    {o.customDomain ?? 'Dominio propio'}
                  </button>
                </td>
                <td className="p-3 capitalize">{o.sector}</td>
                <td className="p-3 text-xs">{o.users} usuarios · {o.assets} activos · {o.openLoans} préstamos abiertos</td>
                <td className="p-3">
                  <select className={inputCls} defaultValue={o.plan} onChange={(e) => update(o.id, { plan: e.target.value as PlatformOrg['plan'] })}>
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
                  <div className="flex flex-col gap-1">
                    <Button variant={o.isActive ? 'secondary' : 'primary'} onClick={() => update(o.id, { isActive: !o.isActive })}>
                      {o.isActive ? 'Suspender' : 'Reactivar'}
                    </Button>
                    <Button variant="ghost" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>
                      Excepciones
                    </Button>
                  </div>
                </td>
              </tr>
              {open === o.id && (
                <tr className="border-t border-slate-100 bg-slate-50">
                  <td colSpan={6} className="p-3">
                    <Overrides orgId={o.id} onChange={refresh} />
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

interface OverridesInfo {
  items: EntitlementOverride[];
  features: Feature[];
  usageLimits: string[];
}

const USAGE_LABEL: Record<string, string> = { assistantQuestionsPerDay: 'Preguntas al asistente por día' };
const LIMIT_KINDS: OverrideKind[] = ['asset_limit', 'user_limit', 'site_limit'];

function overrideText(o: Pick<EntitlementOverride, 'kind' | 'key' | 'value'>) {
  if (o.kind === 'feature') return `${FEATURE_LABEL[o.key as Feature] ?? o.key}: ${o.value ? 'incluida' : 'cerrada'}`;
  const what = o.kind === 'usage_limit' ? USAGE_LABEL[o.key] ?? o.key : OVERRIDE_LABEL[o.kind];
  return `${what}: ${o.value === null ? 'sin límite' : Number(o.value).toLocaleString('es-CO')}`;
}

/** Excepciones comerciales de una organización: límites o secciones fuera de su plan, con motivo y vigencia. */
function Overrides({ orgId, onChange }: { orgId: string; onChange: () => void }) {
  const [info, setInfo] = useState<OverridesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<OverrideKind>('asset_limit');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    call<OverridesInfo>(`/organizations/${orgId}/overrides`).then(setInfo).catch((e) => setError(e.message));
  }, [orgId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
      onChange();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const parsed =
      kind === 'feature' ? value === 'true' : value.trim() === '' && kind !== 'asset_limit' ? null : Number(value);
    const ok = await run(() =>
      call(`/organizations/${orgId}/overrides`, {
        body: {
          kind,
          ...(kind === 'feature' || kind === 'usage_limit' ? { key } : {}),
          value: parsed,
          reason,
          ...(expires ? { expiresAt: new Date(`${expires}T23:59:59`).toISOString() } : {}),
        },
      })
    );
    if (ok) (setValue(''), setReason(''), setExpires(''));
  }

  async function revoke(id: string) {
    const r = await promptDialog({
      title: 'Revocar excepción',
      fields: [{ name: 'reason', label: 'Motivo', type: 'textarea', required: true, minLength: 5 }],
      confirmLabel: 'Revocar',
      danger: true,
    });
    const why = r?.reason;
    if (why) run(() => call(`/overrides/${id}/revoke`, { body: { reason: why } }));
  }

  if (!info) return error ? <Alert>{error}</Alert> : <div className="text-xs text-slate-500">Cargando excepciones…</div>;
  const kinds: OverrideKind[] = [...LIMIT_KINDS, ...(info.features.length ? (['feature'] as const) : []), ...(info.usageLimits.length ? (['usage_limit'] as const) : [])];
  return (
    <div className="space-y-3 text-sm">
      {info.items.length === 0 ? (
        <p className="text-xs text-slate-500">Sin excepciones: la organización tiene lo de su plan.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {info.items.map((o) => (
            <li key={o.id} className="flex flex-wrap items-start justify-between gap-2 p-2">
              <div>
                <div className={`font-medium ${o.revokedAt ? 'text-slate-500 line-through' : ''}`}>{overrideText(o)}</div>
                <div className="text-xs text-slate-500">
                  {o.reason} · {o.createdByName}, {new Date(o.createdAt).toLocaleDateString()}
                  {o.expiresAt && ` · vence ${new Date(o.expiresAt).toLocaleDateString()}`}
                  {o.revokedAt && ` · revocada por ${o.revokedByName}: ${o.revokeReason}`}
                </div>
              </div>
              {!o.revokedAt && (
                <Button variant="ghost" disabled={busy} onClick={() => revoke(o.id)}>
                  Revocar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={create} className="grid gap-2 md:grid-cols-6">
        <Field label="Tipo">
          <select
            className={inputCls}
            value={kind}
            onChange={(e) => {
              const k = e.target.value as OverrideKind;
              setKind(k);
              setKey(k === 'feature' ? info.features[0] ?? '' : k === 'usage_limit' ? info.usageLimits[0] ?? '' : '');
              setValue(k === 'feature' ? 'true' : '');
            }}
          >
            {kinds.map((k) => <option key={k} value={k}>{OVERRIDE_LABEL[k]}</option>)}
          </select>
        </Field>
        {kind === 'feature' && (
          <Field label="Sección">
            <select className={inputCls} value={key} onChange={(e) => setKey(e.target.value)}>
              {info.features.map((f) => <option key={f} value={f}>{FEATURE_LABEL[f]}</option>)}
            </select>
          </Field>
        )}
        {kind === 'usage_limit' && (
          <Field label="Consumo">
            <select className={inputCls} value={key} onChange={(e) => setKey(e.target.value)}>
              {info.usageLimits.map((u) => <option key={u} value={u}>{USAGE_LABEL[u] ?? u}</option>)}
            </select>
          </Field>
        )}
        <Field label="Valor" hint={kind === 'feature' ? undefined : kind === 'asset_limit' ? 'Número de activos' : 'Vacío = sin límite'}>
          {kind === 'feature' ? (
            <select className={inputCls} value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="true">Incluir</option>
              <option value="false">Cerrar</option>
            </select>
          ) : (
            <input className={inputCls} type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} required={kind === 'asset_limit'} />
          )}
        </Field>
        <Field label="Vence (opcional)">
          <input className={inputCls} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </Field>
        <Field label="Motivo">
          <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} required placeholder="Ej.: piloto acordado con ventas" />
        </Field>
        <div className="flex items-end">
          <Button className="w-full" disabled={busy}>Agregar excepción</Button>
        </div>
      </form>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** Registro comercial de toda la plataforma: cambios manuales, excepciones e incidencias de pago. */
function BillingChanges({ refresh }: { refresh: number }) {
  const [action, setAction] = useState('');
  const [data, setData] = useState<{ items: BillingChange[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    call<{ items: BillingChange[]; total: number }>(`/billing-changes?pageSize=50${action ? `&action=${action}` : ''}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [action, refresh]);

  const show = (v: Record<string, unknown>) =>
    Object.entries(v)
      .filter(([, x]) => x !== null && x !== undefined && x !== '')
      .map(([k, x]) => `${k}: ${String(x)}`)
      .join(' · ');

  return (
    <Card className="mt-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Registro comercial</h2>
        <select className={`${inputCls} max-w-64`} aria-label="Filtrar por tipo" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Todo</option>
          {Object.entries(BILLING_ACTION_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      {error && <Alert>{error}</Alert>}
      {!data ? (
        <p className="text-xs text-slate-500">Cargando…</p>
      ) : data.items.length === 0 ? (
        <p className="text-xs text-slate-500">Sin registros.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {data.items.map((c) => (
            <li key={c.id} className="py-2">
              <div className="flex flex-wrap justify-between gap-2">
                <span className={`font-medium ${c.action === 'incidencia_monto' ? 'text-rose-700' : ''}`}>
                  {BILLING_ACTION_LABEL[c.action] ?? c.action} · {c.orgName ?? 'organización borrada'}
                </span>
                <span className="text-xs text-slate-500">{new Date(c.at).toLocaleString()} · {c.actorName}</span>
              </div>
              {c.reason && <div className="text-xs text-slate-600">Motivo: {c.reason}</div>}
              {Object.keys(c.before).length > 0 && <div className="text-xs text-slate-500">Antes: {show(c.before)}</div>}
              {Object.keys(c.after).length > 0 && <div className="text-xs text-slate-500">Después: {show(c.after)}</div>}
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.items.length && <p className="text-xs text-slate-500">Mostrando los {data.items.length} más recientes de {data.total}.</p>}
    </Card>
  );
}

const cop = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) : '—');

/** Cómo va el negocio: ingreso recurrente, por plan y a quién conviene llamar. */
function Commercial({ refresh }: { refresh: number }) {
  const [data, setData] = useState<CommercialSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    call<CommercialSummary>('/commercial').then(setData, (e) => setError(e.message));
  }, [refresh]);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="mb-4 text-xs text-slate-500">Cargando resumen comercial…</p>;
  const c = data.counts;
  const tiles: Array<[string, string, string]> = [
    ['Ingreso mensual recurrente', cop(data.mrrCop), `${c.paying} organizaciones pagando`],
    ['Cobrado en 30 días', cop(data.revenue.last30Cop), `${data.revenue.payments30} pagos · 30 días antes: ${cop(data.revenue.previous30Cop)}`],
    ['En prueba', String(c.trials), `${data.trialsEnding.length} terminan en ${TRIAL_ENDING_DAYS} días`],
    ['Organizaciones', String(c.organizations), `${c.new30} nuevas en 30 días · ${c.free} gratis · ${c.suspended} suspendidas`],
  ];
  const list = (title: string, hint: string, items: CommercialOrg[], extra: (o: CommercialOrg) => string) => (
    <Card className="space-y-2 text-sm">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-xs text-slate-500">{hint}</p>
      {items.length === 0 ? <p className="text-xs text-slate-500">Ninguna.</p> : (
        <ul className="divide-y divide-slate-100">
          {items.slice(0, 8).map((o) => (
            <li key={o.id} className="py-1.5">
              <div className="font-medium">{o.name} <span className="text-xs font-normal text-slate-500">· {PLAN_LABEL[o.plan]}</span></div>
              <div className="text-xs break-all text-slate-600">{extra(o)}{o.ownerEmail ? ` · ${o.ownerEmail}` : ''}</div>
            </li>
          ))}
          {items.length > 8 && <li className="py-1.5 text-xs text-slate-500">y {items.length - 8} más</li>}
        </ul>
      )}
    </Card>
  );
  return (
    <section className="mb-6 space-y-4" aria-label="Resumen comercial">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, value, note]) => (
          <Card key={label}>
            <div className="text-xs text-slate-500">{label}</div>
            <div className="mt-1 text-xl font-bold">{value}</div>
            <div className="text-xs text-slate-500">{note}</div>
          </Card>
        ))}
      </div>
      <Card className="overflow-x-auto p-0">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-600">
            <tr><th scope="col" className="px-3 py-2 text-left">Plan</th><th scope="col" className="px-3 py-2 text-right">Organizaciones</th><th scope="col" className="px-3 py-2 text-right">Pagando</th><th scope="col" className="px-3 py-2 text-right">Ingreso mensual</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.byPlan.map((p) => (
              <tr key={p.plan}><th scope="row" className="px-3 py-2 text-left font-medium">{PLAN_LABEL[p.plan]}</th><td className="px-3 py-2 text-right">{p.organizations}</td><td className="px-3 py-2 text-right">{p.paying}</td><td className="px-3 py-2 text-right">{p.plan === 'gratis' ? '—' : cop(p.mrrCop)}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="grid gap-4 md:grid-cols-3">
        {list('Pruebas por terminar', `Terminan en ${TRIAL_ENDING_DAYS} días o menos: buen momento para acompañarlas.`, data.trialsEnding, (o) => `termina el ${shortDate(o.planUntil)}`)}
        {list('Renovaciones próximas', `Planes pagos que vencen en ${RENEWAL_DAYS} días o menos.`, data.renewals, (o) => `vence el ${shortDate(o.planUntil)}`)}
        {list('Cerca del límite', `Usan el ${Math.round(NEAR_LIMIT * 100)} % o más de sus activos: candidatas a subir de plan.`, data.nearLimit, (o) => `${o.assets} de ${o.assetLimit} activos`)}
      </div>
      <p className="text-xs text-slate-500">El ingreso mensual se estima con el precio vigente de cada plan. Lo cobrado suma pagos aprobados por las pasarelas (no los simulados).</p>
    </section>
  );
}
