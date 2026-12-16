import { useState } from 'react';
import { LogOut } from 'lucide-react';
import type { AssetCategory, LoanPolicy, User, UserRole } from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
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
        <PolicyCard info={info} editable={isOwner} onChange={onChange} />
        {canManage && <CategoriesCard />}
        {canManage && <TeamCard isOwner={isOwner} />}
        <Card className="text-sm">
          <h2 className="mb-2 font-semibold">Plan</h2>
          <p>
            Plan <b className="capitalize">{info.org.plan}</b>: hasta {info.org.assetLimit} activos.
          </p>
          <p className="mt-1 text-slate-500">Para ampliar el plan, contacta a ventas.</p>
        </Card>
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

function CategoriesCard() {
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));
  const [f, setF] = useState({ name: '', defaultLoanHours: 24, requiresPhotos: false });
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/categories', { body: f });
      setF({ name: '', defaultLoanHours: 24, requiresPhotos: false });
      cats.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">Categorías</h2>
      <ul className="mb-3 divide-y divide-slate-100 text-sm">
        {cats.data?.items.map((c) => (
          <li key={c.id} className="flex justify-between py-1.5">
            <span>{c.name}</span>
            <span className="text-xs text-slate-500">
              {c.defaultLoanHours >= 48 ? `${Math.round(c.defaultLoanHours / 24)} días` : `${c.defaultLoanHours} h`}
              {c.requiresPhotos ? ' · fotos obligatorias' : ''}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="grid grid-cols-3 gap-2">
        <input className={`${inputCls} col-span-3`} placeholder="Nueva categoría" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} type="number" min={1} title="Horas de préstamo" value={f.defaultLoanHours} onChange={(e) => setF({ ...f, defaultLoanHours: Number(e.target.value) })} />
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={f.requiresPhotos} onChange={(e) => setF({ ...f, requiresPhotos: e.target.checked })} /> Fotos
        </label>
        <Button>Agregar</Button>
      </form>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Card>
  );
}

function TeamCard({ isOwner }: { isOwner: boolean }) {
  const users = useLoad(() => api<{ items: User[] }>('/users'));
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
  async function toggle(u: User) {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body: { isActive: !u.isActive } });
      users.reload();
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
            </div>
            {u.role !== 'owner' && (
              <Button variant="ghost" onClick={() => toggle(u)}>
                {u.isActive ? 'Desactivar' : 'Activar'}
              </Button>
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
