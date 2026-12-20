import { useState } from 'react';
import type { Loan } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { CONDITION_LABEL, fmtDate, relative } from '../lib/format';
import { LoanDetail } from './LoanDetail';
import { Alert, Card, Empty, PageHeader, useLoad } from '../ui';

const TABS = [
  { key: 'open', label: 'Abiertos' },
  { key: 'overdue', label: 'Vencidos' },
  { key: 'closed', label: 'Cerrados' },
] as const;

export function LoansPage({ id, go, can }: { id?: string; go: (r: Route) => void; can: { operate: boolean } }) {
  return id ? <LoanDetail id={id} go={go} canOperate={can.operate} /> : <LoanList go={go} />;
}

function LoanList({ go }: { go: (r: Route) => void }) {
  const [status, setStatus] = useState<(typeof TABS)[number]['key']>('open');
  const { data, error } = useLoad(() => api<{ items: Loan[]; total: number }>(`/loans${qs({ status, pageSize: 200 })}`), [status]);
  return (
    <>
      <PageHeader title="Préstamos" />
      <div className="mb-3 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setStatus(t.key)}
            className={`rounded-full px-3 py-1 text-sm font-medium ${status === t.key ? 'bg-brand-700 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      <Card className="overflow-x-auto p-0">
        {data && data.items.length === 0 && <Empty>No hay préstamos aquí.</Empty>}
        {data && data.items.length > 0 && (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Activo</th>
                <th className="px-3 py-2">Persona</th>
                <th className="px-3 py-2">Prestado</th>
                <th className="px-3 py-2">{status === 'closed' ? 'Devuelto' : 'Vence'}</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2">
                    <button className="font-medium text-brand-700" onClick={() => go({ page: 'activos', id: l.assetId })}>
                      {l.assetName}
                    </button>
                    <div className="text-xs text-slate-500">{l.assetCode}</div>
                  </td>
                  <td className="px-3 py-2">
                    <button onClick={() => go({ page: 'personas', id: l.borrowerId })}>{l.borrowerName}</button>
                    <div className="text-xs text-slate-500">{l.borrowerCode}</div>
                  </td>
                  <td className="px-3 py-2 text-xs">{fmtDate(l.checkedOutAt)}</td>
                  <td className={`px-3 py-2 text-xs ${l.isOverdue ? 'font-semibold text-rose-700' : ''}`}>
                    {status === 'closed' ? fmtDate(l.returnedAt) : `${fmtDate(l.dueAt)} (${relative(l.dueAt)})`}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {CONDITION_LABEL[l.conditionIn ?? l.conditionOut]}
                    {l.damages.length > 0 && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800">con daños</span>}
                    {l.recordedOffline && <span className="ml-1 rounded bg-slate-100 px-1">sin conexión</span>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button className="text-xs font-medium text-brand-700 underline" onClick={() => go({ page: 'prestamos', id: l.id })}>
                      Ver acta
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
