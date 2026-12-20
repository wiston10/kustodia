import type { DashboardStats, Loan } from '@kustodia/shared';
import { AlertTriangle, Boxes, Clock, Lock, Wrench } from 'lucide-react';
import type { Route } from '../App';
import { api } from '../lib/api';
import { fmtDate, relative } from '../lib/format';
import { Alert, Card, Empty, PageHeader, useLoad } from '../ui';

export function DashboardPage({ go }: { go: (r: Route) => void }) {
  const { data, error } = useLoad(() => api<{ stats: DashboardStats; overdue: Loan[] }>('/dashboard'));
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-slate-500">Cargando…</p>;
  const s = data.stats;
  const inUse = s.assets.disponible + s.assets.prestado + s.assets.mantenimiento + s.assets.traslado;
  const tiles = [
    { label: 'Disponibles', value: s.assets.disponible, icon: Boxes, color: 'text-emerald-700' },
    { label: 'Prestados', value: s.assets.prestado, icon: Clock, color: 'text-sky-700' },
    { label: 'Vencidos', value: s.overdueLoans, icon: AlertTriangle, color: s.overdueLoans ? 'text-rose-700' : 'text-slate-700' },
    { label: 'En mantenimiento', value: s.assets.mantenimiento, icon: Wrench, color: 'text-amber-700' },
    { label: 'Personas bloqueadas', value: s.blockedBorrowers, icon: Lock, color: 'text-slate-700' },
  ];
  return (
    <>
      <PageHeader title="Panel" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map((t) => (
          <Card key={t.label}>
            <t.icon size={18} className={t.color} />
            <div className={`mt-2 text-2xl font-bold ${t.color}`}>{t.value}</div>
            <div className="text-xs text-slate-500">{t.label}</div>
          </Card>
        ))}
      </div>
      <Card className="mt-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">Activos del plan</span>
          <span className="text-slate-500">
            {inUse} de {s.assetLimit}
            {inUse >= s.assetLimit * 0.9 && (
              <button className="ml-2 font-semibold text-brand-700 underline" onClick={() => go({ page: 'ajustes' })}>
                Ampliar plan
              </button>
            )}
          </span>
        </div>
        <div className="mt-2 h-2 rounded-full bg-slate-100">
          <div className="h-2 rounded-full bg-brand-600" style={{ width: `${Math.min(100, (inUse / s.assetLimit) * 100)}%` }} />
        </div>
        <p className="mt-2 text-xs text-slate-500">{s.loansLast30Days} préstamos en los últimos 30 días.</p>
      </Card>
      <Card className="mt-4">
        <h2 className="mb-2 font-semibold">Préstamos vencidos</h2>
        {data.overdue.length === 0 ? (
          <Empty>Nada vencido. 👌</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.overdue.map((l) => (
              <li key={l.id} className="flex items-center justify-between py-2 text-sm">
                <button className="text-left" onClick={() => go({ page: 'activos', id: l.assetId })}>
                  <div className="font-medium">{l.assetName}</div>
                  <div className="text-xs text-slate-500">
                    {l.borrowerName} · {l.assetCode}
                  </div>
                </button>
                <div className="text-right text-xs">
                  <div className="font-semibold text-rose-700">Venció {relative(l.dueAt)}</div>
                  <div className="text-slate-500">{fmtDate(l.dueAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
