import { useState } from 'react';
import { Trash2, Zap } from 'lucide-react';
import {
  allowedActions,
  AUTOMATION_ACTION_LABEL,
  INCIDENT_KIND_LABEL,
  INCIDENT_KINDS,
  INCIDENT_SEVERITIES,
  INCIDENT_SEVERITY_LABEL,
  WEBHOOK_EVENTS,
  type AssetCategory,
  type AutomationAction,
  type AutomationParams,
  type AutomationRule,
  type AutomationRun,
  type IncidentKind,
  type IncidentSeverity,
  type Site,
  type User,
  type WebhookEvent,
} from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtCop, fmtDate } from '../lib/format';
import { Alert, Button, Card, Empty, Field, inputCls, useLoad, confirmDialog } from '../ui';

const ALL = Object.keys(WEBHOOK_EVENTS) as WebhookEvent[];
const RUN_LABEL: Record<AutomationRun['status'], string> = { hecha: 'Hecha', omitida: 'Omitida', fallida: 'Falló' };

/** Reglas «cuando pase X, hacer Z» que corren solas cada minuto sobre los eventos de la organización. */
export function AutomationsCard() {
  const rules = useLoad(() => api<AutomationRule[]>('/automations'));
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));
  const sites = useLoad(() => api<{ items: Site[] }>('/sites'));
  const users = useLoad(() => api<{ items: User[] }>('/users'));
  const [open, setOpen] = useState(false);
  const catName = (id?: string | null) => cats.data?.items.find((c) => c.id === id)?.name;
  const siteName = (id?: string | null) => sites.data?.items.find((s) => s.id === id)?.name;
  const userName = (id: string) => users.data?.items.find((u) => u.id === id)?.name ?? 'una persona del equipo';

  const describe = (r: AutomationRule) => {
    const when = [catName(r.conditions.categoryId) && `categoría ${catName(r.conditions.categoryId)}`, siteName(r.conditions.siteId) && `sede ${siteName(r.conditions.siteId)}`, r.conditions.minValue ? `valor desde ${fmtCop(r.conditions.minValue)}` : null].filter(Boolean);
    const p = r.params as Record<string, string>;
    const what =
      r.action === 'avisar' ? `avisar por correo a ${p.to === 'user' ? userName(p.userId) : p.to === 'owner' ? 'quien creó la cuenta' : 'administradores'}`
      : r.action === 'abrir_incidencia' ? `abrir una incidencia de ${INCIDENT_KIND_LABEL[p.kind as IncidentKind].toLowerCase()}, gravedad ${INCIDENT_SEVERITY_LABEL[p.severity as IncidentSeverity].toLowerCase()}`
      : `dejar una advertencia: «${p.reason}»`;
    return `Cuando: ${WEBHOOK_EVENTS[r.event].replace(/\.$/, '').toLowerCase()}${when.length ? ` (${when.join(', ')})` : ''} → ${what}.`;
  };

  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Zap size={18} className="text-brand-700" /> Reglas automáticas</h2>
      <p className="text-slate-600">
        «Cuando pase esto, haz aquello», sin programar. Se revisan cada minuto y actúan una sola vez por cada hecho. Solo avisan o crean algo nuevo: nunca borran ni cambian lo que ya existe.
        Una regla nueva o reactivada empieza a contar desde ese momento.
      </p>
      {rules.error && <Alert>{rules.error}</Alert>}
      {!rules.loading && !rules.error && rules.data?.length === 0 && <Empty>Aún no hay reglas.</Empty>}
      <ul className="divide-y divide-slate-100">
        {rules.data?.map((r) => <RuleRow key={r.id} r={r} text={describe(r)} onChange={rules.reload} />)}
      </ul>
      {open ? (
        <RuleForm cats={cats.data?.items ?? []} sites={sites.data?.items ?? []} users={users.data?.items ?? []} onDone={() => (setOpen(false), rules.reload())} onCancel={() => setOpen(false)} />
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>Nueva regla</Button>
      )}
    </Card>
  );
}

function RuleRow({ r, text, onChange }: { r: AutomationRule; text: string; onChange: () => void }) {
  const [runs, setRuns] = useState<AutomationRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <li className="space-y-1 py-2">
      <div className="font-medium">{r.name}{r.isActive ? '' : <span className="ml-2 text-xs font-normal text-slate-500">Apagada</span>}</div>
      <div className="text-xs text-slate-600">{text}</div>
      <div className="text-xs text-slate-500">{r.runs === 1 ? 'Actuó 1 vez' : `Actuó ${r.runs} veces`}{r.lastRunAt ? ` · la última ${fmtDate(r.lastRunAt)}` : ''}</div>
      <div className="-ml-2 flex flex-wrap">
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => run(async () => setRuns(runs ? null : await api<AutomationRun[]>(`/automations/${r.id}/runs`)))}>Qué hizo</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => run(async () => (await api(`/automations/${r.id}`, { method: 'PATCH', body: { isActive: !r.isActive } }), onChange()))}>{r.isActive ? 'Apagar' : 'Encender'}</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" aria-label={`Borrar la regla ${r.name}`} onClick={async () => (await confirmDialog('¿Borrar esta regla? Lo que ya hizo se conserva.')) && run(async () => (await api(`/automations/${r.id}`, { method: 'DELETE' }), onChange()))}><Trash2 size={14} /></Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {runs && (runs.length === 0 ? <p className="text-xs text-slate-500">Todavía no ha actuado.</p> : (
        <ul className="space-y-1 text-xs text-slate-600">
          {runs.map((x) => <li key={x.id}>{fmtDate(x.at)} · {WEBHOOK_EVENTS[x.eventType]} · {RUN_LABEL[x.status]}{x.detail ? `: ${x.detail}` : ''}</li>)}
        </ul>
      ))}
    </li>
  );
}

function RuleForm({ cats, sites, users, onDone, onCancel }: { cats: AssetCategory[]; sites: Site[]; users: User[]; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [event, setEvent] = useState<WebhookEvent>('prestamo.vencido');
  const [action, setAction] = useState<AutomationAction>('avisar');
  const [categoryId, setCategoryId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [minValue, setMinValue] = useState('');
  const [to, setTo] = useState('admins');
  const [kind, setKind] = useState<IncidentKind>('falla');
  const [severity, setSeverity] = useState<IncidentSeverity>('media');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const actions = allowedActions(event);
  const act = actions.includes(action) ? action : 'avisar';
  const staff = users.filter((u) => u.isActive);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const params: AutomationParams =
      act === 'avisar' ? (to === 'admins' || to === 'owner' ? { to } : { to: 'user', userId: to })
      : act === 'abrir_incidencia' ? { kind, severity }
      : { reason };
    try {
      await api('/automations', { body: { name, event, action: act, params, conditions: { categoryId: categoryId || null, siteId: siteId || null, minValue: minValue ? Number(minValue) : null } } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form className="space-y-2 rounded-lg border border-slate-200 p-3" onSubmit={save}>
      <Field label="Nombre">
        <input className={inputCls} required minLength={2} maxLength={120} placeholder="Ej.: Equipos costosos vencidos" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Cuando">
        <select className={inputCls} value={event} onChange={(e) => setEvent(e.target.value as WebhookEvent)}>
          {ALL.map((ev) => <option key={ev} value={ev}>{WEBHOOK_EVENTS[ev]}</option>)}
        </select>
      </Field>
      <fieldset className="grid gap-2 sm:grid-cols-3">
        <legend className="mb-1 font-medium text-slate-700">Solo si el activo (opcional)</legend>
        <Field label="Es de la categoría">
          <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Cualquiera</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Está en la sede">
          <select className={inputCls} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Cualquiera</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Vale desde (COP)">
          <input className={inputCls} type="number" min={0} step={1000} inputMode="numeric" value={minValue} onChange={(e) => setMinValue(e.target.value)} />
        </Field>
      </fieldset>
      <Field label="Hacer">
        <select className={inputCls} value={act} onChange={(e) => setAction(e.target.value as AutomationAction)}>
          {actions.map((a) => <option key={a} value={a}>{AUTOMATION_ACTION_LABEL[a]}</option>)}
        </select>
      </Field>
      {act === 'avisar' && (
        <Field label="A quién">
          <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="admins">Administradores</option>
            <option value="owner">Quien creó la cuenta</option>
            {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
      )}
      {act === 'abrir_incidencia' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Tipo">
            <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as IncidentKind)}>
              {INCIDENT_KINDS.map((k) => <option key={k} value={k}>{INCIDENT_KIND_LABEL[k]}</option>)}
            </select>
          </Field>
          <Field label="Gravedad">
            <select className={inputCls} value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
              {INCIDENT_SEVERITIES.map((s) => <option key={s} value={s}>{INCIDENT_SEVERITY_LABEL[s]}</option>)}
            </select>
          </Field>
        </div>
      )}
      {act === 'advertir_persona' && (
        <Field label="Motivo de la advertencia">
          <input className={inputCls} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button>Guardar regla</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </form>
  );
}
