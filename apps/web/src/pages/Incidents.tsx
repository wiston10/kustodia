import { useState } from 'react';
import { ArrowLeft, Plus, Siren, Wrench } from 'lucide-react';
import {
  defaultIncidentSeverity,
  INCIDENT_KIND_LABEL,
  INCIDENT_KINDS,
  INCIDENT_SEVERITIES,
  INCIDENT_SEVERITY_LABEL,
  INCIDENT_STATUS_LABEL,
  isIncidentClosed,
  type Incident,
  type IncidentKind,
  type IncidentNote,
  type IncidentSeverity,
  type IncidentStatus,
} from '@kustodia/shared';
import type { Route } from '../App';
import { PhotoInput, PhotoStrip } from '../capture';
import { api, qs } from '../lib/api';
import { fmtCop, fmtDate, relative } from '../lib/format';
import { usePlan } from '../lib/plan';
import { AssetPick, type Picked } from './Pickers';
import { Alert, Badge, Button, Card, DataTable, Field, PageHeader, Tabs, inputCls, promptDialog, tabPanelProps, toast, useLoad, type Column, type Tone } from '../ui';

type Can = { manage: boolean; operate: boolean };
type Go = (r: Route) => void;

export const SEVERITY_TONE: Record<IncidentSeverity, Tone> = { alta: 'danger', media: 'warning', baja: 'info' };
const STATUS_TONE: Record<IncidentStatus, Tone> = { abierta: 'brand', en_curso: 'violet', resuelta: 'success', descartada: 'neutral' };

export const SeverityBadge = ({ s }: { s: IncidentSeverity }) => <Badge tone={SEVERITY_TONE[s]}>Gravedad {INCIDENT_SEVERITY_LABEL[s].toLowerCase()}</Badge>;
const StatusBadge = ({ s }: { s: IncidentStatus }) => <Badge tone={STATUS_TONE[s]}>{INCIDENT_STATUS_LABEL[s]}</Badge>;

/** Texto de la fecha límite: vencida en rojo, o cuánto falta. */
function Due({ i }: { i: Incident }) {
  if (isIncidentClosed(i.status)) return <span className="text-ink-subtle">Cerrada {i.closedAt ? relative(i.closedAt) : ''}</span>;
  return <span className={i.late ? 'font-medium text-danger-700' : 'text-ink-muted'}>{i.late ? `venció ${relative(i.dueAt)}` : `vence ${relative(i.dueAt)}`}</span>;
}

const TABS = [
  { key: 'abiertas', label: 'Abiertas' },
  { key: 'cerradas', label: 'Cerradas' },
  { key: 'todas', label: 'Todas' },
] as const;
type Tab = (typeof TABS)[number]['key'];

/** Incidencias: daños, pérdidas, robos y fallas como casos con responsable, fecha límite, bitácora y cierre. */
export function IncidentsPage({ id, go, can }: { id?: string; go: Go; can: Can }) {
  if (id) return <IncidentDetail id={id} go={go} can={can} />;
  return <IncidentList go={go} can={can} />;
}

function IncidentList({ go, can }: { go: Go; can: Can }) {
  const [status, setStatus] = useState<Tab>('abiertas');
  const [severity, setSeverity] = useState('');
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  const [form, setForm] = useState(false);
  const list = useLoad(() => api<{ items: Incident[]; total: number }>(`/incidents${qs({ status, severity, q, mine: mine ? 'true' : '', pageSize: 200 })}`), [status, severity, mine, q]);

  const columns: Column<Incident>[] = [
    {
      key: 'caso',
      header: 'Incidencia',
      cell: (i) => (
        <div className="min-w-0">
          <div className="font-medium">
            <span className="text-ink-subtle">{i.code}</span> {i.title}
          </div>
          <div className="text-xs text-ink-muted">
            {INCIDENT_KIND_LABEL[i.kind]} · {i.assetName} ({i.assetCode}){i.borrowerName ? ` · ${i.borrowerName}` : ''}
          </div>
        </div>
      ),
      sort: (i) => i.number,
    },
    { key: 'gravedad', header: 'Gravedad', cell: (i) => <SeverityBadge s={i.severity} />, sort: (i) => INCIDENT_SEVERITIES.indexOf(i.severity) },
    { key: 'estado', header: 'Estado', cell: (i) => <StatusBadge s={i.status} />, hideOnMobile: true },
    { key: 'cargo', header: 'A cargo', cell: (i) => i.assignedName ?? <span className="text-ink-subtle">Sin asignar</span>, hideOnMobile: true, sort: (i) => i.assignedName ?? '' },
    { key: 'limite', header: 'Fecha límite', cell: (i) => <Due i={i} />, sort: (i) => i.dueAt },
  ];

  return (
    <>
      <PageHeader
        title="Incidencias"
        description="Daños, pérdidas, robos y fallas: quién los atiende, para cuándo y cómo se cerraron."
        actions={
          can.operate && (
            <Button onClick={() => setForm(!form)}>
              <Plus size={16} aria-hidden /> Nueva incidencia
            </Button>
          )
        }
      />
      {form && (
        <NewIncident
          onCancel={() => setForm(false)}
          onCreated={(i) => {
            toast(`${i.code} abierta.`);
            go({ page: 'incidencias', id: i.id });
          }}
        />
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs label="Estado de las incidencias" variant="pill" idBase="incidencias" items={[...TABS]} value={status} onChange={setStatus} />
        <select className={`${inputCls} max-w-44`} aria-label="Gravedad" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">Toda gravedad</option>
          {INCIDENT_SEVERITIES.map((s) => (
            <option key={s} value={s}>
              Gravedad {INCIDENT_SEVERITY_LABEL[s].toLowerCase()}
            </option>
          ))}
        </select>
        <input className={`${inputCls} max-w-60`} type="search" aria-label="Buscar" placeholder="Buscar: INC-12, activo, persona" value={q} onChange={(e) => setQ(e.target.value)} />
        {can.operate && (
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Solo las mías
          </label>
        )}
      </div>
      {list.error && <Alert>{list.error}</Alert>}
      <div {...tabPanelProps('incidencias', status)} className="outline-none">
        <Card className="p-0">
          <DataTable
            caption={`Incidencias ${TABS.find((t) => t.key === status)!.label.toLowerCase()}`}
            columns={columns}
            rows={list.data?.items}
            rowKey={(i) => i.id}
            rowLabel={(i) => `${i.code} ${i.title}`}
            onRowClick={(i) => go({ page: 'incidencias', id: i.id })}
            loading={list.loading && !list.data}
            empty={status === 'abiertas' ? 'No hay incidencias abiertas.' : 'No hay incidencias.'}
          />
        </Card>
      </div>
    </>
  );
}

interface Assignee {
  id: string;
  name: string;
}
const useAssignees = (enabled: boolean) => useLoad(() => (enabled ? api<{ items: Assignee[] }>('/incidents/assignees') : Promise.resolve({ items: [] as Assignee[] })), [enabled]);

/** Abrir una incidencia. Con `asset` ya elegido (desde la ficha del activo) no pide el activo. */
export function NewIncident({ asset, onCreated, onCancel }: { asset?: Picked; onCreated: (i: Incident) => void; onCancel: () => void }) {
  const assignees = useAssignees(true);
  const [picked, setPicked] = useState<Picked | null>(asset ?? null);
  const [kind, setKind] = useState<IncidentKind>('dano');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [f, setF] = useState({ title: '', description: '', assignedTo: '', photos: [] as string[] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) return setError('Elige el activo.');
    setBusy(true);
    try {
      const i = await api<Incident>('/incidents', {
        body: {
          assetId: picked.id,
          kind,
          ...(severity ? { severity } : {}),
          ...(f.title.trim() ? { title: f.title } : {}),
          ...(f.description.trim() ? { description: f.description } : {}),
          ...(f.assignedTo ? { assignedTo: f.assignedTo } : {}),
          photos: f.photos,
        },
      });
      onCreated(i);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <h2 className="font-semibold sm:col-span-2">Nueva incidencia</h2>
        {!asset && (
          <Field label="Activo">
            <AssetPick value={picked} onPick={setPicked} />
          </Field>
        )}
        <Field label="¿Qué pasó?">
          <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as IncidentKind)}>
            {INCIDENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {INCIDENT_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Gravedad" hint="La fecha límite sale de la gravedad: alta 2 días, media 7, baja 15.">
          <select className={inputCls} value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity | '')}>
            <option value="">Sugerida: {INCIDENT_SEVERITY_LABEL[defaultIncidentSeverity(kind)]}</option>
            {INCIDENT_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {INCIDENT_SEVERITY_LABEL[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="A cargo de">
          <select className={inputCls} value={f.assignedTo} onChange={(e) => setF({ ...f, assignedTo: e.target.value })}>
            <option value="">Sin asignar</option>
            {assignees.data?.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Título (opcional)">
          <input className={inputCls} maxLength={200} placeholder={`${INCIDENT_KIND_LABEL[kind]}: ${picked?.title ?? 'nombre del activo'}`} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="Descripción">
          <textarea className={inputCls} rows={3} maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <PhotoInput label="Fotos" photos={f.photos} onChange={(photos) => setF({ ...f, photos })} />
        </div>
        {error && (
          <div className="sm:col-span-2">
            <Alert>{error}</Alert>
          </div>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <Button disabled={busy}>Abrir incidencia</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </form>
    </Card>
  );
}

function IncidentDetail({ id, go, can }: { id: string; go: Go; can: Can }) {
  const { has } = usePlan();
  const d = useLoad(() => api<{ incident: Incident; notes: IncidentNote[] }>(`/incidents/${id}`), [id]);
  const assignees = useAssignees(can.operate);
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      d.reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const back = (
    <Button variant="ghost" onClick={() => go({ page: 'incidencias' })}>
      <ArrowLeft size={16} aria-hidden /> Incidencias
    </Button>
  );
  if (d.error) return <>{back}<Alert>{d.error}</Alert></>;
  if (!d.data) return back;
  const i = d.data.incident;
  const open = !isIncidentClosed(i.status);
  const edit = can.operate && open;
  const patch = (body: object, done: string) => run(() => api(`/incidents/${i.id}`, { method: 'PATCH', body }), done);

  return (
    <>
      {back}
      <PageHeader
        title={`${i.code} · ${i.title}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge s={i.status} /> <SeverityBadge s={i.severity} /> <span>{INCIDENT_KIND_LABEL[i.kind]}</span> · <Due i={i} />
          </span>
        }
        actions={
          <>
            {edit && i.status === 'abierta' && (
              <Button variant="secondary" disabled={busy} onClick={() => patch({ status: 'en_curso' }, 'Marcada en curso.')}>
                Marcar en curso
              </Button>
            )}
            {edit && has('mantenimiento') && i.assetStatus === 'disponible' && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={async () => {
                  const r = await promptDialog({ title: 'Enviar a mantenimiento', description: 'El activo queda en mantenimiento, ligado a esta incidencia.', fields: [{ name: 'provider', label: 'Taller o responsable (opcional)' }], confirmLabel: 'Enviar' });
                  if (r) run(() => api(`/incidents/${i.id}/maintenance`, { body: r.provider ? { provider: r.provider } : {} }), 'Enviado a mantenimiento.');
                }}
              >
                <Wrench size={16} aria-hidden /> Enviar a mantenimiento
              </Button>
            )}
            {edit && <Button onClick={() => setClosing(!closing)}>Cerrar incidencia</Button>}
            {!open && can.manage && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={async () => {
                  const r = await promptDialog({ title: 'Reabrir incidencia', fields: [{ name: 'reason', label: '¿Por qué se reabre?', required: true, minLength: 3 }], confirmLabel: 'Reabrir' });
                  if (r) run(() => api(`/incidents/${i.id}/reopen`, { body: { reason: r.reason } }), 'Incidencia reabierta.');
                }}
              >
                Reabrir
              </Button>
            )}
          </>
        }
      />
      {closing && edit && <CloseForm i={i} onDone={() => (setClosing(false), d.reload(), toast('Incidencia cerrada.'))} />}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-3 text-sm lg:col-span-1">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
            <dt className="text-ink-muted">Activo</dt>
            <dd>
              <button className="text-left font-medium text-brand-700 underline" onClick={() => go({ page: 'activos', id: i.assetId })}>
                {i.assetName} ({i.assetCode})
              </button>
            </dd>
            {i.borrowerId && (
              <>
                <dt className="text-ink-muted">Lo tenía</dt>
                <dd>
                  <button className="font-medium text-brand-700 underline" onClick={() => go({ page: 'personas', id: i.borrowerId! })}>
                    {i.borrowerName}
                  </button>
                </dd>
              </>
            )}
            {i.loanId && (
              <>
                <dt className="text-ink-muted">Préstamo</dt>
                <dd>
                  <button className="font-medium text-brand-700 underline" onClick={() => go({ page: 'prestamos', id: i.loanId! })}>
                    Ver el préstamo
                  </button>
                </dd>
              </>
            )}
            <dt className="text-ink-muted">A cargo</dt>
            <dd>
              {edit ? (
                <select className={inputCls} aria-label="A cargo de" value={i.assignedTo ?? ''} disabled={busy} onChange={(e) => patch({ assignedTo: e.target.value || null }, 'Responsable actualizado.')}>
                  <option value="">Sin asignar</option>
                  {assignees.data?.items.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              ) : (
                i.assignedName ?? 'Sin asignar'
              )}
            </dd>
            <dt className="text-ink-muted">Gravedad</dt>
            <dd>
              {edit ? (
                <select className={inputCls} aria-label="Gravedad" value={i.severity} disabled={busy} onChange={(e) => patch({ severity: e.target.value }, 'Gravedad actualizada.')}>
                  {INCIDENT_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {INCIDENT_SEVERITY_LABEL[s]}
                    </option>
                  ))}
                </select>
              ) : (
                INCIDENT_SEVERITY_LABEL[i.severity]
              )}
            </dd>
            <dt className="text-ink-muted">Fecha límite</dt>
            <dd>{fmtDate(i.dueAt)}</dd>
            <dt className="text-ink-muted">Abierta</dt>
            <dd>
              {fmtDate(i.openedAt)}
              {i.openedByName ? ` por ${i.openedByName}` : ''}
            </dd>
            {i.maintenanceId && (
              <>
                <dt className="text-ink-muted">Reparación</dt>
                <dd>
                  <button className="font-medium text-brand-700 underline" onClick={() => go({ page: 'activos', id: i.assetId })}>
                    Ver en la ficha del activo
                  </button>
                </dd>
              </>
            )}
            {!open && (
              <>
                <dt className="text-ink-muted">Cierre</dt>
                <dd>
                  {i.resolution}
                  {i.borrowerCharge !== null && <div className="text-ink-muted">Cobrado a la persona: {fmtCop(i.borrowerCharge)}</div>}
                </dd>
              </>
            )}
          </dl>
          {i.description && <p className="whitespace-pre-line border-t border-line pt-3">{i.description}</p>}
          {i.photos.length > 0 && <PhotoStrip photos={i.photos} />}
        </Card>
        <Card className="space-y-3 text-sm lg:col-span-2">
          <h2 className="font-semibold">Bitácora</h2>
          {d.data.notes.length === 0 && <p className="text-ink-subtle">Todavía no hay notas.</p>}
          <ol className="space-y-3">
            {d.data.notes.map((n) => (
              <li key={n.id} className={n.kind === 'cambio' ? 'text-ink-muted' : ''}>
                <div className="text-xs text-ink-subtle">
                  {n.authorName ?? 'Sistema'} · {fmtDate(n.at)}
                </div>
                <div className={`whitespace-pre-line ${n.kind === 'nota' ? 'rounded-control bg-surface-muted px-3 py-2' : 'italic'}`}>{n.body}</div>
              </li>
            ))}
          </ol>
          {edit && (
            <form
              className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) run(() => api(`/incidents/${i.id}/notes`, { body: { body: note } }).then(() => setNote('')), 'Nota agregada.');
              }}
            >
              <textarea className={`${inputCls} flex-1`} rows={2} aria-label="Nueva nota" placeholder="Qué se hizo, con quién se habló…" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
              <Button variant="secondary" disabled={busy || !note.trim()}>
                Agregar nota
              </Button>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}

function CloseForm({ i, onDone }: { i: Incident; onDone: () => void }) {
  const [outcome, setOutcome] = useState<'resuelta' | 'descartada'>('resuelta');
  const [resolution, setResolution] = useState('');
  const [charge, setCharge] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Card className="mb-4">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api(`/incidents/${i.id}/close`, { body: { outcome, resolution, ...(charge ? { borrowerCharge: Number(charge) } : {}) } });
            onDone();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <h2 className="font-semibold sm:col-span-2">Cerrar {i.code}</h2>
        <Field label="Resultado">
          <select className={inputCls} value={outcome} onChange={(e) => setOutcome(e.target.value as 'resuelta' | 'descartada')}>
            <option value="resuelta">Resuelta</option>
            <option value="descartada">Descartada (no era una incidencia)</option>
          </select>
        </Field>
        {i.borrowerId && outcome === 'resuelta' && (
          <Field label={`Cobrado a ${i.borrowerName ?? 'la persona'} (opcional)`}>
            <input className={inputCls} type="number" min={0} value={charge} onChange={(e) => setCharge(e.target.value)} />
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field label="¿Cómo se resolvió?">
            <textarea className={inputCls} rows={2} required minLength={3} maxLength={2000} value={resolution} onChange={(e) => setResolution(e.target.value)} />
          </Field>
        </div>
        {error && (
          <div className="sm:col-span-2">
            <Alert>{error}</Alert>
          </div>
        )}
        <Button className="sm:col-span-2">Cerrar incidencia</Button>
      </form>
    </Card>
  );
}

/** Incidencias de un activo, en su ficha, con el botón para reportar una. */
export function AssetIncidents({ asset, go, can, onChange }: { asset: { id: string; name: string; code: string }; go: Go; can: Can; onChange: () => void }) {
  const list = useLoad(() => api<{ items: Incident[] }>(`/incidents${qs({ assetId: asset.id, status: 'todas', pageSize: 100 })}`), [asset.id]);
  const [form, setForm] = useState(false);
  return (
    <div className="mt-4 space-y-3">
      {form ? (
        <NewIncident
          asset={{ id: asset.id, title: asset.name, detail: asset.code }}
          onCancel={() => setForm(false)}
          onCreated={(i) => {
            toast(`${i.code} abierta.`);
            setForm(false);
            list.reload();
            onChange();
          }}
        />
      ) : (
        can.operate && (
          <Button variant="secondary" onClick={() => setForm(true)}>
            <Siren size={16} aria-hidden /> Reportar incidencia
          </Button>
        )
      )}
      {list.error && <Alert>{list.error}</Alert>}
      <Card className="p-0">
        {list.data?.items.length === 0 && <p className="px-4 py-6 text-center text-sm text-ink-subtle">Este activo no tiene incidencias.</p>}
        <ul className="divide-y divide-line">
          {list.data?.items.map((i) => (
            <li key={i.id}>
              <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-surface-muted" onClick={() => go({ page: 'incidencias', id: i.id })}>
                <span className="min-w-[12rem] flex-1">
                  <span className="font-medium">
                    <span className="text-ink-subtle">{i.code}</span> {i.title}
                  </span>
                  <span className="block text-xs">
                    <Due i={i} />
                  </span>
                </span>
                <SeverityBadge s={i.severity} />
                <StatusBadge s={i.status} />
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
