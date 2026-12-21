import { useState } from 'react';
import { Fingerprint, LogOut, Trash2 } from 'lucide-react';
import type { AssetCategory, LoanPolicy, User, UserRole } from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
import { biometricError, deviceName, startRegistration, useBiometricsAvailable } from '../lib/security';
import { BillingCard } from './Billing';
import { ApiKeysCard, WebhooksCard } from './Integrations';
import { BrandingCard } from './Branding';
import { PrivacyCard } from './Privacy';
import { AssistantCard } from './Assistant';
import { KiosksCard, PortalCard } from './SelfService';
import { NotificationsCard } from './Notifications';
import { useSites } from './Sites';
import { Alert, Button, Card, Field, inputCls, PageHeader, useLoad } from '../ui';

const ROLE_LABEL: Record<UserRole, string> = { owner: 'Dueño', admin: 'Administrador', operador: 'Operador', consulta: 'Consulta' };

export function SettingsPage({ info, onChange, onLogout }: { info: SessionInfo; onChange: (s: SessionInfo) => void; onLogout: () => void }) {
  const isOwner = info.user.role === 'owner';
  const canManage = isOwner || info.user.role === 'admin';
  return (
    <>
      <PageHeader
        title="Ajustes"
        actions={
          <Button variant="secondary" onClick={onLogout}>
            <LogOut size={16} /> Salir
          </Button>
        }
      />
      <div className="grid gap-4 md:grid-cols-2">
        {canManage && <BillingCard info={info} onChange={onChange} />}
        <PolicyCard info={info} editable={isOwner} onChange={onChange} />
        {canManage && <NotificationsCard />}
        <BiometricsCard />
        <SessionsCard onLogout={onLogout} />
        {canManage && <CategoriesCard />}
        {canManage && <TeamCard isOwner={isOwner} />}
        {canManage && <AssistantCard />}
        {canManage && <PortalCard />}
        {canManage && <KiosksCard />}
        {canManage && <BrandingCard info={info} onChange={onChange} />}
        {canManage && <PrivacyCard />}
        {canManage && <ApiKeysCard />}
        {canManage && <WebhooksCard />}
      </div>
    </>
  );
}

function PolicyCard({ info, editable, onChange }: { info: SessionInfo; editable: boolean; onChange: (s: SessionInfo) => void }) {
  const [p, setP] = useState<LoanPolicy>(info.org.policy);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const num = (k: keyof LoanPolicy) => (e: React.ChangeEvent<HTMLInputElement>) => setP({ ...p, [k]: Number(e.target.value) });
  const bool = (k: keyof LoanPolicy) => (e: React.ChangeEvent<HTMLInputElement>) => setP({ ...p, [k]: e.target.checked });
  async function save() {
    try {
      const org = await api('/organization', { method: 'PATCH', body: { policy: p } });
      onChange({ ...info, org });
      setMsg({ kind: 'ok', text: 'Reglas guardadas.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Reglas de préstamo</h2>
      <fieldset disabled={!editable} className="space-y-3">
        <Field label="Préstamos abiertos por persona">
          <input className={inputCls} type="number" min={1} value={p.maxOpenLoansPerBorrower} onChange={num('maxOpenLoansPerBorrower')} />
        </Field>
        <Field label="Minutos de gracia antes de contar retraso">
          <input className={inputCls} type="number" min={0} value={p.graceMinutes} onChange={num('graceMinutes')} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={p.autoBlockOnLate} onChange={bool('autoBlockOnLate')} /> Bloquear automáticamente al devolver tarde
        </label>
        {p.autoBlockOnLate && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Días de bloqueo por día de retraso">
              <input className={inputCls} type="number" min={0} value={p.blockDaysPerLateDay} onChange={num('blockDaysPerLateDay')} />
            </Field>
            <Field label="Máximo de días de bloqueo">
              <input className={inputCls} type="number" min={0} value={p.maxBlockDays} onChange={num('maxBlockDays')} />
            </Field>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={p.damagedGoesToMaintenance} onChange={bool('damagedGoesToMaintenance')} /> Si vuelve dañado, enviarlo a mantenimiento
        </label>
      </fieldset>
      {editable ? <Button onClick={save}>Guardar reglas</Button> : <p className="text-xs text-slate-500">Solo el dueño puede cambiar las reglas.</p>}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </Card>
  );
}

const RULES = [
  ['requiresPhotos', 'Fotos'],
  ['requiresSignature', 'Firma'],
  ['requiresPersonPhoto', 'Foto de quien recoge'],
  ['requiresApproval', 'Visto bueno'],
] as const;
const NO_RULES = { requiresPhotos: false, requiresSignature: false, requiresPersonPhoto: false, requiresApproval: false };

function CategoriesCard() {
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));
  const [f, setF] = useState({ name: '', defaultLoanHours: 24, ...NO_RULES });
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/categories', { body: f });
      setF({ name: '', defaultLoanHours: 24, ...NO_RULES });
      cats.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function update(id: string, patch: Partial<AssetCategory>) {
    try {
      await api(`/categories/${id}`, { method: 'PATCH', body: patch });
      setError(null);
      cats.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">Categorías</h2>
      <p className="mb-2 text-xs text-slate-500">Marca lo que será obligatorio al prestar. Con visto bueno, un operador solo entrega si un administrador aprobó la solicitud.</p>
      <ul className="mb-3 divide-y divide-slate-100 text-sm">
        {cats.data?.items.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 py-1.5">
            <span>{c.name}</span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              {c.defaultLoanHours >= 48 ? `${Math.round(c.defaultLoanHours / 24)} días` : `${c.defaultLoanHours} h`}
              {RULES.map(([k, label]) => (
                <label key={k} className="flex items-center gap-1">
                  <input type="checkbox" checked={c[k]} onChange={(e) => update(c.id, { [k]: e.target.checked })} /> {label}
                </label>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="grid grid-cols-3 gap-2">
        <input className={`${inputCls} col-span-3`} placeholder="Nueva categoría" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} type="number" min={1} title="Horas de préstamo" value={f.defaultLoanHours} onChange={(e) => setF({ ...f, defaultLoanHours: Number(e.target.value) })} />
        <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {RULES.map(([k, label]) => (
            <label key={k} className="flex items-center gap-1">
              <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}
            </label>
          ))}
        </div>
        <Button className="col-span-3">Agregar</Button>
      </form>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Card>
  );
}

function TeamCard({ isOwner }: { isOwner: boolean }) {
  const users = useLoad(() => api<{ items: User[] }>('/users'));
  const sites = useSites();
  const active = sites.data?.items.filter((s) => s.isActive) ?? [];
  const [f, setF] = useState({ name: '', email: '', role: 'operador', password: '' });
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/users', { body: f });
      setF({ name: '', email: '', role: 'operador', password: '' });
      setError(null);
      users.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function update(u: User, patch: Partial<User>) {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body: patch });
      setError(null);
      users.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function logoutUser(u: User) {
    if (!confirm(`¿Cerrar las sesiones abiertas de ${u.name}? Tendrá que volver a entrar en todos sus equipos.`)) return;
    try {
      await api(`/users/${u.id}/logout-all`, { body: {} });
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">Equipo</h2>
      <ul className="mb-3 divide-y divide-slate-100 text-sm">
        {users.data?.items.map((u) => (
          <li key={u.id} className="flex items-center justify-between py-1.5">
            <div>
              <div className={u.isActive ? '' : 'text-slate-400 line-through'}>{u.name}</div>
              <div className="text-xs text-slate-500">
                {u.email} · {ROLE_LABEL[u.role]}
              </div>
              {active.length > 1 && u.isActive && u.role !== 'owner' && (
                <select
                  aria-label={`Sede de ${u.name}`}
                  title="Lo que esta persona reciba queda en su sede"
                  className="mt-1 rounded border border-slate-300 bg-white px-1 py-0.5 text-xs"
                  value={u.siteId ?? ''}
                  onChange={(e) => update(u, { siteId: e.target.value || null })}
                >
                  <option value="">Sin sede fija</option>
                  {active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
            </div>
            {u.role !== 'owner' && (
              <div className="flex flex-col items-end">
                <Button variant="ghost" onClick={() => update(u, { isActive: !u.isActive })}>
                  {u.isActive ? 'Desactivar' : 'Activar'}
                </Button>
                {u.isActive && (
                  <Button variant="ghost" className="text-xs" onClick={() => logoutUser(u)} title="Por ejemplo, si perdió el celular">
                    Cerrar sus sesiones
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="grid grid-cols-2 gap-2">
        <input className={inputCls} placeholder="Nombre" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} placeholder="Correo" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="operador">Operador (presta y recibe)</option>
          <option value="consulta">Consulta (solo ver)</option>
          {isOwner && <option value="admin">Administrador</option>}
        </select>
        <input className={inputCls} placeholder="Contraseña inicial" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <Button className="col-span-2">Agregar al equipo</Button>
      </form>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Card>
  );
}

interface Passkey {
  id: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Vincular Face ID / Touch ID / huella de este dispositivo para entrar sin clave. */
function BiometricsCard() {
  const available = useBiometricsAvailable();
  const list = useLoad<Passkey[]>(() => api('/auth/passkeys'));
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function enroll() {
    setMsg(null);
    try {
      const options = await api('/auth/passkeys/register/options', { body: {} });
      const response = await startRegistration({ optionsJSON: options });
      await api('/auth/passkeys/register/verify', { body: { response, deviceName: deviceName() } });
      setMsg({ kind: 'ok', text: 'Listo. La próxima vez puedes entrar con Face ID / huella.' });
      list.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: biometricError(e) });
    }
  }

  async function remove(id: string) {
    await api(`/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
    list.reload();
  }

  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Fingerprint size={18} className="text-brand-700" /> Face ID / huella
      </h2>
      <p className="text-slate-600">
        Entra sin escribir tu clave usando la biometría de tu dispositivo. Tu huella o tu rostro nunca salen del teléfono.
      </p>
      {list.data?.length ? (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {list.data.map((p) => (
            <li key={p.id} className="flex items-center justify-between px-3 py-2">
              <span>
                <b>{p.deviceName}</b>
                <span className="block text-xs text-slate-500">
                  Vinculado {new Date(p.createdAt).toLocaleDateString()}
                  {p.lastUsedAt ? ` · último uso ${new Date(p.lastUsedAt).toLocaleDateString()}` : ''}
                </span>
              </span>
              <Button variant="ghost" onClick={() => remove(p.id)} aria-label="Quitar">
                <Trash2 size={16} />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {available ? (
        <Button variant="secondary" onClick={enroll}>
          <Fingerprint size={16} /> Activar en este dispositivo
        </Button>
      ) : (
        <Alert kind="info">Este navegador o dispositivo no tiene Face ID / huella disponible.</Alert>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </Card>
  );
}

/** Cerrar la sesión en todos los equipos: celular perdido, computador compartido. */
function SessionsCard({ onLogout }: { onLogout: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function logoutAll() {
    if (!confirm('¿Cerrar tu sesión en todos los equipos, incluido este? Tendrás que volver a entrar.')) return;
    try {
      await api('/auth/logout-all', { body: {} });
      onLogout();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <LogOut size={18} className="text-brand-700" /> Sesiones
      </h2>
      <p className="text-slate-600">Si perdiste un equipo o entraste en uno compartido, cierra tu sesión en todos a la vez.</p>
      <Button variant="secondary" onClick={logoutAll}>Cerrar sesión en todos los equipos</Button>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}
