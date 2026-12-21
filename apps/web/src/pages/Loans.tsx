import { useState } from 'react';
import type { Loan } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { CONDITION_LABEL, fmtDate, relative } from '../lib/format';
import { LoanDetail } from './LoanDetail';
import { ArrowLeftRight } from 'lucide-react';
import { Alert, Badge, Card, DataTable, EmptyState, PageHeader, Tabs, tabPanelProps, useLoad } from '../ui';

const TABS = [
  { key: 'open', label: 'Abiertos' },
  { key: 'overdue', label: 'Vencidos' },
  { key: 'closed', label: 'Cerrados' },
] as const;

export function LoansPage({ id, go, can }: { id?: string; go: (r: Route) => void; can: { operate: boolean; manage: boolean } }) {
  return id ? <LoanDetail id={id} go={go} canOperate={can.operate} canManage={can.manage} /> : <LoanList go={go} />;
}

function LoanList({ go }: { go: (r: Route) => void }) {
  const [status, setStatus] = useState<(typeof TABS)[number]['key']>('open');
  const { data, error } = useLoad(() => api<{ items: Loan[]; total: number }>(`/loans${qs({ status, pageSize: 200 })}`), [status]);
  return (
    <>
      <PageHeader title="Préstamos" />
      <Tabs label="Estado de los préstamos" variant="pill" idBase="prestamos" items={[...TABS]} value={status} onChange={setStatus} />
      {error && <Alert>{error}</Alert>}
      <div {...tabPanelProps('prestamos', status)} className="outline-none">
      <Card className="p-0">
        <DataTable
          caption={`Préstamos ${TABS.find((t) => t.key === status)!.label.toLowerCase()}`}
          rows={data?.items}
          rowKey={(l) => l.id}
          onRowClick={(l) => go({ page: 'prestamos', id: l.id })}
          rowLabel={(l) => `Abrir el acta de ${l.assetName} con ${l.borrowerName}`}
          rowClassName={(l) => (l.isOverdue && status !== 'closed' ? 'bg-danger-50/40' : '')}
          initialSort={{ key: 'vence', dir: status === 'closed' ? 'desc' : 'asc' }}
          empty={
            <EmptyState icon={ArrowLeftRight} title={status === 'overdue' ? 'Nada vencido' : 'No hay préstamos aquí'}>
              {status === 'open' ? 'Presta desde Escanear: QR del activo y luego el de la persona.' : undefined}
            </EmptyState>
          }
          columns={[
            {
              key: 'activo',
              header: 'Activo',
              sort: (l) => l.assetName,
              cell: (l) => (
                <>
                  <span className="font-medium text-brand-800">{l.assetName}</span>
                  <span className="block text-xs text-ink-subtle">{l.assetCode}</span>
                </>
              ),
            },
            {
              key: 'persona',
              header: 'Persona',
              sort: (l) => l.borrowerName,
              cell: (l) => (
                <>
                  {l.borrowerName}
                  <span className="block text-xs text-ink-subtle">{l.borrowerCode}</span>
                </>
              ),
            },
            { key: 'prestado', header: 'Prestado', sort: (l) => l.checkedOutAt, cell: (l) => <span className="text-xs">{fmtDate(l.checkedOutAt)}</span>, hideOnMobile: true },
            {
              key: 'vence',
              header: status === 'closed' ? 'Devuelto' : 'Vence',
              sort: (l) => (status === 'closed' ? l.returnedAt : l.dueAt),
              cell: (l) =>
                status === 'closed' ? (
                  <span className="text-xs">{fmtDate(l.returnedAt)}</span>
                ) : (
                  <span className={`text-xs ${l.isOverdue ? 'font-semibold text-danger-700' : ''}`}>
                    {fmtDate(l.dueAt)}
                    <span className="block">{relative(l.dueAt)}</span>
                  </span>
                ),
            },
            {
              key: 'estado',
              header: 'Estado',
              hideOnMobile: true,
              cell: (l) => (
                <span className="flex flex-wrap gap-1">
                  <Badge>{CONDITION_LABEL[l.conditionIn ?? l.conditionOut]}</Badge>
                  {l.damages.length > 0 && <Badge tone="warning">con daños</Badge>}
                  {l.recordedOffline && <Badge>sin conexión</Badge>}
                </span>
              ),
            },
          ]}
        />
      </Card>
      </div>
    </>
  );
}
