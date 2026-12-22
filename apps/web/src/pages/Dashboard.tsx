import type { AttentionItem, AttentionKind, DashboardStats, Loan } from '@kustodia/shared';
import { AlertTriangle, ArrowRight, Boxes, CalendarClock, CheckCircle2, Clock, Gauge, Inbox, Lock, ShieldAlert, ShieldCheck, Truck, Wrench, type LucideIcon } from 'lucide-react';
import type { Route } from '../App';
import { api } from '../lib/api';
import { routePath } from '../lib/router';
import { fmtDate, relative } from '../lib/format';
import { Alert, Badge, Card, DataTable, EmptyState, PageHeader, Skeleton, SkeletonRows, useLoad, type Tone } from '../ui';

type Can = { manage: boolean; operate: boolean };

const ATTENTION: Record<AttentionKind, { icon: LucideIcon; title: (n: number) => string; detail: (i: AttentionItem) => string; route: Route; cta: string }> = {
  prestamos_vencidos: {
    icon: AlertTriangle,
    title: (n) => (n === 1 ? '1 préstamo vencido' : `${n} préstamos vencidos`),
    detail: (i) => (i.oldestAt ? `El más antiguo venció ${relative(i.oldestAt)}.` : 'Contacta a quien lo tiene.'),
    route: { page: 'prestamos' },
    cta: 'Ver préstamos',
  },
  habeas_data: {
    icon: ShieldCheck,
    title: (n) => (n === 1 ? '1 solicitud de Habeas Data por responder' : `${n} solicitudes de Habeas Data por responder`),
    detail: (i) => (i.severity === 'alta' ? 'Hay al menos una vencida: la ley da 15 días hábiles.' : `La primera vence ${i.oldestAt ? relative(i.oldestAt) : 'pronto'}.`),
    route: { page: 'ajustes', section: 'privacidad' },
    cta: 'Responder',
  },
  solicitudes_pendientes: {
    icon: Inbox,
    title: (n) => (n === 1 ? '1 solicitud espera visto bueno' : `${n} solicitudes esperan visto bueno`),
    detail: (i) => (i.oldestAt ? `La más antigua llegó ${relative(i.oldestAt)}.` : 'Alguien espera en el mostrador.'),
    route: { page: 'solicitudes' },
    cta: 'Revisar',
  },
  traslados_en_transito: {
    icon: Truck,
    title: (n) => (n === 1 ? '1 traslado en camino' : `${n} traslados en camino`),
    detail: (i) => (i.oldestAt ? `El más antiguo salió ${relative(i.oldestAt)}. Confirma la llegada en la sede de destino.` : 'Confirma la llegada.'),
    route: { page: 'sedes' },
    cta: 'Ver sedes',
  },
  mantenimiento_abierto: {
    icon: Wrench,
    title: (n) => (n === 1 ? '1 activo en mantenimiento' : `${n} activos en mantenimiento`),
    detail: (i) => (i.oldestAt ? `El más antiguo entró ${relative(i.oldestAt)}.` : 'Ciérralos al volver del arreglo.'),
    route: { page: 'activos' },
    cta: 'Ver activos',
  },
  reservas_proximas: {
    icon: CalendarClock,
    title: (n) => (n === 1 ? '1 reserva empieza en las próximas 24 horas' : `${n} reservas empiezan en las próximas 24 horas`),
    detail: (i) => (i.oldestAt ? `La primera empieza ${relative(i.oldestAt)}. Ten los activos listos.` : 'Ten los activos listos.'),
    route: { page: 'reservas' },
    cta: 'Ver reservas',
  },
  garantias_por_vencer: {
    icon: ShieldAlert,
    title: (n) => (n === 1 ? '1 garantía vence este mes' : `${n} garantías vencen este mes`),
    detail: (i) => (i.oldestAt ? `La primera vence ${relative(i.oldestAt)}. Revisa si hay que reclamar algo antes.` : 'Revisa si hay que reclamar algo antes.'),
    route: { page: 'activos', warranty: 'por_vencer' },
    cta: 'Ver activos',
  },
  limite_plan: {
    icon: Gauge,
    title: () => 'Estás cerca del límite de activos de tu plan',
    detail: (i) => (i.severity === 'alta' ? 'Llegaste al límite: no se pueden registrar más activos.' : 'Pasaste el 90 % de los activos incluidos.'),
    route: { page: 'ajustes', section: 'plan' },
    cta: 'Ver plan',
  },
};

const SEVERITY: Record<AttentionItem['severity'], { label: string; tone: Tone; icon: string }> = {
  alta: { label: 'Urgente', tone: 'danger', icon: 'bg-danger-50 text-danger-700' },
  media: { label: 'Pronto', tone: 'warning', icon: 'bg-warning-50 text-warning-700' },
  baja: { label: 'Seguimiento', tone: 'info', icon: 'bg-info-50 text-info-700' },
};

export function DashboardPage({ go, can }: { go: (r: Route) => void; can: Can }) {
  const { data, error } = useLoad(() => api<{ stats: DashboardStats; overdue: Loan[]; attention: AttentionItem[] }>('/dashboard'));
  if (error) return <Alert>{error}</Alert>;
  const s = data?.stats;
  const inUse = s ? s.assets.disponible + s.assets.prestado + s.assets.mantenimiento + s.assets.traslado : 0;
  const tiles = s
    ? [
        { label: 'Disponibles', value: s.assets.disponible, icon: Boxes, color: 'text-success-700', route: { page: 'activos' } as Route },
        { label: 'Prestados', value: s.assets.prestado, icon: Clock, color: 'text-info-700', route: { page: 'prestamos' } as Route },
        { label: 'Vencidos', value: s.overdueLoans, icon: AlertTriangle, color: s.overdueLoans ? 'text-danger-700' : 'text-ink', route: { page: 'prestamos' } as Route },
        { label: 'En mantenimiento', value: s.assets.mantenimiento, icon: Wrench, color: 'text-warning-700', route: { page: 'activos' } as Route },
        { label: 'Personas bloqueadas', value: s.blockedBorrowers, icon: Lock, color: 'text-ink', route: { page: 'personas' } as Route },
      ]
    : [];

  return (
    <>
      <PageHeader title="Panel" description={new Intl.DateTimeFormat('es-CO', { dateStyle: 'full' }).format(new Date())} />

      <section aria-labelledby="atencion" className="mb-6">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 id="atencion" className="text-sm font-semibold uppercase tracking-wide text-ink-subtle">
            Requiere intervención
          </h2>
          <a
            href="/operaciones"
            onClick={(e) => (e.preventDefault(), go({ page: 'operaciones' }))}
            className="text-sm font-medium text-brand-700 underline"
          >
            Abrir el centro de operaciones
          </a>
        </div>
        <Card className="p-0">
          {!data ? (
            <SkeletonRows rows={3} />
          ) : data.attention.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Todo en orden">
              No hay préstamos vencidos, solicitudes ni casos abiertos que necesiten a alguien ahora.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {data.attention.map((i) => {
                const a = ATTENTION[i.kind];
                const sev = SEVERITY[i.severity];
                return (
                  <li key={i.kind}>
                    <a
                      href={routePath(a.route)}
                      onClick={(e) => (e.preventDefault(), go(a.route))}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-surface-muted"
                    >
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${sev.icon}`}>
                        <a.icon size={20} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{a.title(i.count)}</span>
                          <Badge tone={sev.tone}>{sev.label}</Badge>
                        </span>
                        <span className="block text-sm text-ink-muted">{a.detail(i)}</span>
                      </span>
                      <span className="hidden items-center gap-1 text-sm font-semibold text-brand-700 sm:flex">
                        {a.cta} <ArrowRight size={16} aria-hidden />
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      <section aria-label="Resumen" className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {!s
          ? Array.from({ length: 5 }, (_, i) => (
              <Card key={i}>
                <Skeleton className="h-5 w-5" />
                <Skeleton className="mt-3 h-7 w-12" />
                <Skeleton className="mt-2 h-3 w-20" />
              </Card>
            ))
          : tiles.map((t) => (
              <a key={t.label} href={routePath(t.route)} onClick={(e) => (e.preventDefault(), go(t.route))} className="rounded-card border border-line bg-surface p-4 shadow-card transition hover:shadow-raised">
                <t.icon size={18} className={t.color} aria-hidden />
                <div className={`mt-2 text-2xl font-bold ${t.color}`}>{t.value.toLocaleString('es-CO')}</div>
                <div className="text-xs text-ink-muted">{t.label}</div>
              </a>
            ))}
      </section>

      {s && (
        <Card className="mt-4">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">Activos del plan</span>
            <span className="text-ink-muted">
              {inUse.toLocaleString('es-CO')} de {s.assetLimit.toLocaleString('es-CO')}
              {can.manage && inUse >= s.assetLimit * 0.9 && (
                <button className="ml-2 font-semibold text-brand-700 underline" onClick={() => go({ page: 'ajustes', section: 'plan' })}>
                  Ampliar plan
                </button>
              )}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-slate-100" role="progressbar" aria-label="Activos del plan" aria-valuemin={0} aria-valuemax={s.assetLimit} aria-valuenow={inUse}>
            <div className={`h-2 rounded-full ${inUse >= s.assetLimit ? 'bg-danger-600' : 'bg-brand-600'}`} style={{ width: `${Math.min(100, (inUse / s.assetLimit) * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs text-ink-muted">{s.loansLast30Days.toLocaleString('es-CO')} préstamos en los últimos 30 días.</p>
        </Card>
      )}

      <Card className="mt-4 p-0">
        <h2 className="px-4 pt-4 font-semibold">Préstamos vencidos</h2>
        <DataTable
          caption="Préstamos vencidos"
          rows={data?.overdue}
          rowKey={(l) => l.id}
          onRowClick={(l) => go({ page: 'prestamos', id: l.id })}
          rowLabel={(l) => `Abrir el acta de ${l.assetName}`}
          empty={<p className="px-4 py-6 text-sm text-ink-subtle">Nada vencido.</p>}
          columns={[
            {
              key: 'activo',
              header: 'Activo',
              cell: (l) => (
                <>
                  <span className="font-medium">{l.assetName}</span>
                  <span className="block text-xs text-ink-subtle">{l.assetCode}</span>
                </>
              ),
            },
            { key: 'persona', header: 'Persona', cell: (l) => l.borrowerName },
            {
              key: 'vencio',
              header: 'Venció',
              align: 'right',
              cell: (l) => (
                <>
                  <span className="font-semibold text-danger-700">{relative(l.dueAt)}</span>
                  <span className="block text-xs text-ink-subtle">{fmtDate(l.dueAt)}</span>
                </>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
