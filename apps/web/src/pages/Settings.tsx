import { useState } from 'react';
import { Fingerprint, Lock, LogOut, Trash2 } from 'lucide-react';
import { FEATURE_LABEL, type AssetCategory, type LoanPolicy, type User, type UserRole } from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
import { biometricError, deviceName, startRegistration, useBiometricsAvailable } from '../lib/security';
import { BillingPage } from './Billing';
import type { Route } from '../App';
import { SETTINGS_SECTIONS, type SettingsSection } from '../lib/router';
import { ApiKeysCard, EventsCard, WebhooksCard } from './Integrations';
import { AutomationsCard } from './Automations';
import { BrandingCard } from './Branding';
import { PrivacyCard } from './Privacy';
import { AssistantCard } from './Assistant';
import { KiosksCard, PortalCard } from './SelfService';
import { NotificationsCard } from './Notifications';
import { ApprovalRulesCard } from './Approvals';
import { useSites } from './Sites';
import { Alert, Button, Card, Field, Gate, inputCls, LockedCard, LockedSection, PageHeader, Tabs, tabPanelProps, useLoad, confirmDialog, explainLocked, toast } from '../ui';
import { usePlan } from '../lib/plan';

const ROLE_LABEL: Record<UserRole, string> = { owner: 'Dueño', admin: 'Administrador', operador: 'Operador', consulta: 'Consulta' };

const SECTION_LABEL: Record<SettingsSection, string> = {
  organizacion: 'Organización',
  equipo: 'Equipo',
  plan: 'Plan y facturación',
  integraciones: 'Integraciones',
  seguridad: 'Seguridad',
  privacidad: 'Privacidad',
};
/** Lo que ven el dueño y los administradores; los demás roles solo ven su organización (en lectura) y su seguridad. */
const MANAGER_ONLY: SettingsSection[] = ['equipo', 'plan', 'integraciones', 'privacidad'];

export function SettingsPage({
  info,
  section,
  go,
  onChange,
  onLogout,
}: {
  info: SessionInfo;
  section?: SettingsSection;
  go: (r: Route) => void;
  onChange: (s: SessionInfo) => void;
  onLogout: () => void;
}) {
  const { has } = usePlan();
  const isOwner = info.user.role === 'owner';
  const canManage = isOwner || info.user.role === 'admin';
  const allowed = SETTINGS_SECTIONS.filter((k) => canManage || !MANAGER_ONLY.includes(k));
  const current = section && allowed.includes(section) ? section : allowed[0];
  return (
    <>
      <PageHeader
        title="Ajustes"
        description={info.org.name}
        actions={
          <Button variant="secondary" onClick={onLogout}>
            <LogOut size={16} /> Salir
          </Button>
        }
      />
      <Tabs
        label="Secciones de ajustes"
        idBase="ajustes"
        items={allowed.map((k) => ({ key: k, label: SECTION_LABEL[k] }))}
        value={current}
        onChange={(k) => go({ page: 'ajustes', section: k })}
      />
      <div {...tabPanelProps('ajustes', current)} className="outline-none">
        {current === 'organizacion' && (
          <div className="grid gap-4 md:grid-cols-2">
            <PolicyCard info={info} editable={isOwner} onChange={onChange} />
            {canManage && <CategoriesCard />}
            {canManage && (
              <Gate feature="solicitudes" manage>
                <ApprovalRulesCard />
              </Gate>
            )}
            {canManage && (
              <Gate feature="marca_blanca" manage>
                <BrandingCard info={info} onChange={onChange} />
              </Gate>
            )}
            {canManage && <NotificationsCard />}
          </div>
        )}
        {current === 'equipo' && <TeamCard isOwner={isOwner} />}
        {current === 'plan' && <BillingPage info={info} onChange={onChange} />}
        {current === 'integraciones' && (
          <div className="grid gap-4 md:grid-cols-2">
            <Gate feature="asistente" manage>
              <AssistantCard />
            </Gate>
            {has('autoservicio') ? (
              <>
                <PortalCard />
                <KiosksCard />
              </>
            ) : (
              <LockedCard feature="autoservicio" manage />
            )}
            {has('api_webhooks') ? (
              <>
                <ApiKeysCard />
                <WebhooksCard />
                <EventsCard />
                <AutomationsCard />
              </>
            ) : (
              <LockedCard feature="api_webhooks" manage />
            )}
          </div>
        )}
        {current === 'seguridad' && (
          <div className="grid gap-4 md:grid-cols-2">
            <BiometricsCard />
            <SessionsCard onLogout={onLogout} />
          </div>
        )}
        {current === 'privacidad' && (has('habeas_data') ? <PrivacyCard /> : <LockedSection feature="habeas_data" manage />)}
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

/** Reglas por categoría y la sección del plan que las abre. Sin la sección se ven con candado y no se pueden encender. */
const RULES = [
  ['requiresPhotos', 'Fotos', 'fotos_firmas'],
  ['requiresSignature', 'Firma', 'fotos_firmas'],
  ['requiresPersonPhoto', 'Foto de quien recoge', 'fotos_firmas'],
  ['requiresApproval', 'Visto bueno', 'solicitudes'],
] as const;
const NO_RULES = { requiresPhotos: false, requiresSignature: false, requiresPersonPhoto: false, requiresApproval: false };

function CategoriesCard() {
  const { has } = usePlan();
  const lockedRules = [...new Set(RULES.filter(([, , feat]) => !has(feat)).map(([, , feat]) => feat))];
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
              {RULES.map(([k, label, feat]) => (
                <label key={k} className={`flex items-center gap-1 ${has(feat) ? '' : 'text-ink-subtle'}`}>
                  {/* Una regla cerrada se puede apagar, pero no encender */}
                  <input type="checkbox" checked={c[k]} disabled={!has(feat) && !c[k]} onChange={(e) => update(c.id, { [k]: e.target.checked })} /> {label}
                  {!has(feat) && <Lock size={11} aria-label="No incluido en tu plan" />}
                </label>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="grid grid-cols-3 gap-2">
        <input className={`${inputCls} col-span-3`} aria-label="Nueva categoría" placeholder="Nueva categoría" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} type="number" min={1} title="Horas de préstamo" value={f.defaultLoanHours} onChange={(e) => setF({ ...f, defaultLoanHours: Number(e.target.value) })} />
        <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {RULES.filter(([, , feat]) => has(feat)).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1">
              <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}
            </label>
          ))}
        </div>
        <Button className="col-span-3">Agregar</Button>
      </form>
      {lockedRules.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {lockedRules.map((feat) => (
            <button key={feat} type="button" onClick={() => explainLocked(feat, true)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 underline">
              <Lock size={12} aria-hidden /> {FEATURE_LABEL[feat]}: ver plan
            </button>
          ))}
        </div>
      )}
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
    if (!(await confirmDialog(`¿Cerrar las sesiones abiertas de ${u.name}? Tendrá que volver a entrar en todos sus equipos.`))) return;
    try {
      await api(`/users/${u.id}/logout-all`, { body: {} });
      setError(null);
      toast(`Se cerraron las sesiones de ${u.name}.`);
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
              <div className={u.isActive ? '' : 'text-slate-500 line-through'}>{u.name}</div>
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
        <input className={inputCls} aria-label="Nombre" placeholder="Nombre" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} aria-label="Correo" placeholder="Correo" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <select className={inputCls} aria-label="Rol" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="operador">Operador (presta y recibe)</option>
          <option value="consulta">Consulta (solo ver)</option>
          {isOwner && <option value="admin">Administrador</option>}
        </select>
        <input className={inputCls} aria-label="Contraseña inicial" placeholder="Contraseña inicial" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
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
    if (!(await confirmDialog('¿Cerrar tu sesión en todos los equipos, incluido este? Tendrás que volver a entrar.'))) return;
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
