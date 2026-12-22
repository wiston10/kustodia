import { useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Inbox, RefreshCw, ShieldAlert, ShieldCheck, Siren, Truck, Wrench, type LucideIcon } from 'lucide-react';
import type { OperationsBoard, OperationsItem, OperationsQueue, OperationsQueueKind } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { fmtDate, fmtDateOnly, relative } from '../lib/format';
import { usePlan } from '../lib/plan';
import { useSites } from './Sites';
import { Alert, Badge, Button, Card, PageHeader, SkeletonRows, inputCls, promptDialog, toast, useLoad, type Tone } from '../ui';

type Can = { manage: boolean; operate: boolean };
type Go = (r: Route) => void;

interface QueueInfo {
  icon: LucideIcon;
  title: string;
  empty: string;
  /** Texto de la fecha del caso. */
  when: (i: OperationsItem) => string;
  more?: Route;
}

const QUEUES: Record<OperationsQueueKind, QueueInfo> = {
  prestamos_vencidos: { icon: AlertTriangle, title: 'Préstamos vencidos', empty: 'Nadie tiene un activo vencido.', when: (i) => `venció ${relative(i.at!)}`, more: { page: 'prestamos' } },
  vencen_hoy: { icon: Clock, title: 'Vencen en las próximas 24 horas', empty: 'Nada vence en las próximas 24 horas.', when: (i) => `vence ${relative(i.at!)}`, more: { page: 'prestamos' } },
  solicitudes_pendientes: { icon: Inbox, title: 'Solicitudes por aprobar', empty: 'No hay solicitudes esperando.', when: (i) => `llegó ${relative(i.at!)}`, more: { page: 'solicitudes' } },
  reservas_proximas: { icon: CalendarClock, title: 'Reservas que empiezan pronto', empty: 'No hay reservas en las próximas 24 horas.', when: (i) => `empieza ${relative(i.at!)} · ${fmtDate(i.at)}`, more: { page: 'reservas' } },
  traslados_en_transito: { icon: Truck, title: 'Traslados en camino', empty: 'No hay traslados en camino.', when: (i) => `salió ${relative(i.at!)}`, more: { page: 'sedes' } },
  mantenimiento_abierto: { icon: Wrench, title: 'En mantenimiento', empty: 'Ningún activo está en mantenimiento.', when: (i) => `entró ${relative(i.at!)}` },
  garantias_por_vencer: { icon: ShieldAlert, title: 'Garantías por vencer (30 días)', empty: 'Ninguna garantía vence este mes.', when: (i) => `vence el ${fmtDateOnly(i.at)}`, more: { page: 'activos', warranty: 'por_vencer' } },
  incidencias_abiertas: { icon: Siren, title: 'Incidencias abiertas', empty: 'No hay incidencias abiertas.', when: (i) => `${i.late ? 'venció' : 'vence'} ${relative(i.at!)}`, more: { page: 'incidencias' } },
  habeas_data: { icon: ShieldCheck, title: 'Habeas Data por responder', empty: 'No hay solicitudes de titulares abiertas.', when: (i) => `${i.late ? 'venció' : 'vence'} el ${fmtDateOnly(i.at)}`, more: { page: 'ajustes', section: 'privacidad' } },
};

const SEVERITY: Record<OperationsQueue['severity'], { label: string; tone: Tone }> = {
  alta: { label: 'Urgente', tone: 'danger' },
  media: { label: 'Pronto', tone: 'warning' },
  baja: { label: 'Seguimiento', tone: 'info' },
};

const REFRESH_MS = 60_000;

/** Centro de operaciones: todo lo que hay que atender, por colas, con la acción al lado. Se actualiza cada minuto. */
export function OperationsPage({ go, can }: { go: Go; can: Can }) {
  const { has } = usePlan();
  const sites = useSites();
  const [siteId, setSiteId] = useState('');
  const board = useLoad(() => api<OperationsBoard>(`/operations${qs({ siteId })}`), [siteId]);
  useEffect(() => {
    const t = setInterval(() => board.reload(), REFRESH_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);
  const active = sites.data?.items.filter((s) => s.isActive) ?? [];
  const pending = board.data?.queues.filter((q) => q.count > 0) ?? [];
  const clear = board.data?.queues.filter((q) => q.count === 0) ?? [];

  return (
    <>
      <PageHeader
        title="Centro de operaciones"
        description={board.data ? `Todo lo que hay que atender ahora. Actualizado ${relative(board.data.generatedAt)}.` : 'Todo lo que hay que atender ahora.'}
        actions={
          <div className="flex gap-2">
            {has('multisede') && active.length > 1 && (
              <select className={`${inputCls} max-w-48`} aria-label="Sede" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">Todas las sedes</option>
                {active.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <Button variant="secondary" onClick={board.reload} aria-label="Actualizar">
              <RefreshCw size={16} aria-hidden />
            </Button>
          </div>
        }
      />
      {board.error && <Alert>{board.error}</Alert>}
      {!board.data && !board.error && (
        <Card className="p-0">
          <SkeletonRows rows={5} label="Cargando pendientes…" />
        </Card>
      )}
      {board.data && pending.length === 0 && (
        <Card className="flex items-center gap-3">
          <CheckCircle2 size={28} className="text-success-700" aria-hidden />
          <div>
            <div className="font-semibold">Todo al día</div>
            <p className="text-sm text-ink-muted">No hay nada pendiente{siteId ? ' en esta sede' : ''}.</p>
          </div>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {pending.map((q) => (
          <QueueCard key={q.kind} q={q} go={go} can={can} onChange={board.reload} />
        ))}
      </div>
      {clear.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-subtle">Al día</h2>
          <ul className="flex flex-wrap gap-2">
            {clear.map((q) => {
              const Icon = QUEUES[q.kind].icon;
              return (
                <li key={q.kind} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-sm text-ink-muted">
                  <Icon size={14} aria-hidden /> {QUEUES[q.kind].title}
                  <CheckCircle2 size={14} className="text-success-700" aria-label="sin pendientes" />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

function QueueCard({ q, go, can, onChange }: { q: OperationsQueue; go: Go; can: Can; onChange: () => void }) {
  const info = QUEUES[q.kind];
  const sev = SEVERITY[q.severity];
  const titleId = `cola-${q.kind}`;
  return (
    <Card className="p-0">
      <section aria-labelledby={titleId}>
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <info.icon size={20} className="text-ink-muted" aria-hidden />
          <h2 id={titleId} className="flex-1 font-semibold">
            {info.title} <span className="text-ink-subtle">({q.count.toLocaleString('es-CO')})</span>
          </h2>
          <Badge tone={sev.tone}>{sev.label}</Badge>
        </header>
        <ul className="divide-y divide-line">
          {q.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
              {/* En el celular las acciones bajan a su propia línea para no cortar el nombre */}
              <div className="min-w-[14rem] flex-1">
                <div className="truncate font-medium">{i.title}</div>
                <div className="truncate text-sm text-ink-muted">{i.subtitle}</div>
                {i.at && <div className={`text-xs ${i.late ? 'font-medium text-danger-700' : 'text-ink-subtle'}`}>{info.when(i)}</div>}
              </div>
              <Actions kind={q.kind} item={i} go={go} can={can} onChange={onChange} />
            </li>
          ))}
        </ul>
        {(q.count > q.items.length || info.more) && info.more && (
          <div className="border-t border-line px-4 py-2 text-right">
            <button className="text-sm font-medium text-brand-700 underline" onClick={() => go(info.more!)}>
              {q.count > q.items.length ? `Ver los ${q.count.toLocaleString('es-CO')}` : 'Ir a la sección'}
            </button>
          </div>
        )}
      </section>
    </Card>
  );
}

/** Acciones de cada caso. Las que cambian algo llaman a los mismos servicios de siempre (con sus reglas y permisos). */
function Actions({ kind, item: i, go, can, onChange }: { kind: OperationsQueueKind; item: OperationsItem; go: Go; can: Can; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      onChange();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const asset = i.assetId && (
    <Button variant="ghost" onClick={() => go({ page: 'activos', id: i.assetId! })}>
      Ver activo
    </Button>
  );
  switch (kind) {
    case 'prestamos_vencidos':
    case 'vencen_hoy':
      return (
        <div className="flex gap-1">
          {can.operate && (
            <Button variant="secondary" onClick={() => go({ page: 'escanear', preset: { assetCode: i.assetCode!, mode: 'devolver' } })}>
              Recibir
            </Button>
          )}
          <Button variant="ghost" onClick={() => go({ page: 'prestamos', id: i.loanId! })}>
            Ver préstamo
          </Button>
        </div>
      );
    case 'solicitudes_pendientes':
      return i.canDecide ? (
        <div className="flex gap-1">
          <Button variant="secondary" disabled={busy} onClick={() => run(() => api(`/requests/${i.id}/approve`, { body: {} }), 'Solicitud aprobada.')}>
            Aprobar
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              const r = await promptDialog({ title: 'Rechazar solicitud', fields: [{ name: 'note', label: 'Motivo (opcional)' }], confirmLabel: 'Rechazar', danger: true });
              if (r) run(() => api(`/requests/${i.id}/reject`, { body: r.note ? { note: r.note } : {} }), 'Solicitud rechazada.');
            }}
          >
            Rechazar
          </Button>
        </div>
      ) : (
        <Button variant="ghost" onClick={() => go({ page: 'solicitudes' })}>
          Ver
        </Button>
      );
    case 'reservas_proximas':
      return can.operate ? (
        <Button variant="secondary" onClick={() => go({ page: 'escanear', preset: { assetCode: i.assetCode!, borrowerCode: i.borrowerCode } })}>
          Entregar
        </Button>
      ) : (
        asset || null
      );
    case 'traslados_en_transito':
      return can.operate ? (
        <Button variant="secondary" disabled={busy} onClick={() => run(() => api(`/transfers/${i.id}/receive`, { body: {} }), 'Traslado recibido.')}>
          Recibir todo
        </Button>
      ) : null;
    case 'incidencias_abiertas':
      return (
        <Button variant="secondary" onClick={() => go({ page: 'incidencias', id: i.incidentId! })}>
          Atender
        </Button>
      );
    case 'habeas_data':
      return (
        <Button variant="secondary" onClick={() => go({ page: 'ajustes', section: 'privacidad' })}>
          Responder
        </Button>
      );
    default:
      return asset || null;
  }
}
