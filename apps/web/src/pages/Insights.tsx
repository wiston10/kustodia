import { RISK_LABEL, type Insights, type Risk } from '@kustodia/shared';
import type { Route } from '../App';
import { api } from '../lib/api';
import { fmtCop, fmtDate } from '../lib/format';
import { Alert, Card, Empty, useLoad } from '../ui';

const TONE = { bajo: 'bg-slate-100 text-slate-700', medio: 'bg-amber-100 text-amber-900', alto: 'bg-rose-100 text-rose-800' };
export const RiskBadge = ({ level }: { level: Risk['level'] }) => <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[level]}`}>{RISK_LABEL[level]}</span>;
const pct = (n: number) => `${Math.round(n * 100)} %`;

export function InsightsPanel({ go }: { go: (r: Route) => void }) {
  const s = useLoad(() => api<Insights>('/insights'));
  if (s.error) return <Alert>{s.error}</Alert>;
  if (!s.data) return <p className="text-slate-500">Cargando…</p>;
  const { loans, purchases, orgLateRate } = s.data;
  const buy = purchases.items.filter((p) => p.buy);
  return (
    <div className="space-y-6">
      <section>
        <h2 className="font-semibold">Préstamos para tener pendientes</h2>
        <p className="mb-2 text-sm text-slate-500">
          Se calcula con el historial del último año. En general, {pct(orgLateRate)} de los préstamos se devuelven tarde. Es una ayuda para avisar a tiempo; nunca bloquea a nadie.
        </p>
        <Card className="p-0">
          {loans.length === 0 && <Empty>Ningún préstamo abierto tiene señales de riesgo.</Empty>}
          <ul className="divide-y divide-slate-100 text-sm">
            {loans.map((l) => (
              <li key={l.loanId}>
                <button className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50" onClick={() => go({ page: 'prestamos', id: l.loanId })}>
                  <span>
                    <span className="font-medium">{l.assetName}</span> con {l.borrowerName}
                    <span className="block text-slate-600">{l.reasons.join('. ')}.</span>
                    <span className="block text-xs text-slate-500">{l.isOverdue ? 'Venció' : 'Vence'} el {fmtDate(l.dueAt)}{l.value ? ` · ${fmtCop(l.value)}` : ''}</span>
                  </span>
                  {l.mayBeLost ? <span className="shrink-0 rounded-full bg-rose-700 px-2 py-0.5 text-xs font-semibold text-white">Puede perderse</span> : <RiskBadge level={l.level} />}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </section>
      <section>
        <h2 className="font-semibold">Sugerencias de compra</h2>
        <p className="mb-2 text-sm text-slate-500">Según el uso de los últimos {purchases.days} días. Se sugiere comprar cuando en los días cargados se usa 85 % o más, o si se rechazaron varias solicitudes.</p>
        {buy.length > 0 && (
          <div className="mb-3 space-y-2">
            {buy.map((p) => (
              <Alert key={p.category} kind="info">
                Compra {p.buy} más de {p.category}{p.estimatedCost ? `, unos ${fmtCop(p.estimatedCost)}` : ''}.
              </Alert>
            ))}
          </div>
        )}
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>{['Categoría', 'Unidades', 'En uso en días cargados', 'Días sin ninguna libre', 'Rechazadas'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.items.map((p) => (
                <tr key={p.category}>
                  <td className="px-4 py-2 font-medium">{p.category}</td>
                  <td className="px-4 py-2 tabular-nums">{p.units}</td>
                  <td className="px-4 py-2 tabular-nums">{String(p.peak).replace('.', ',')} ({pct(p.occupancy)})</td>
                  <td className="px-4 py-2 tabular-nums">{p.fullDays}</td>
                  <td className="px-4 py-2 tabular-nums">{p.rejected}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {purchases.items.length === 0 && <Empty>Pon categoría a tus activos para ver su uso.</Empty>}
        </Card>
      </section>
    </div>
  );
}

/** En la ficha de una persona; callado si no hay nada que señalar. */
export function BorrowerRisk({ id }: { id: string }) {
  const s = useLoad(() => api<Risk>(`/borrowers/${id}/risk`), [id]);
  if (!s.data || s.data.level === 'bajo') return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
      <RiskBadge level={s.data.level} /> {s.data.reasons.join('. ')}.
    </p>
  );
}
