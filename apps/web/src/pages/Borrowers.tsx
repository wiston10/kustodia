import { useState } from 'react';
import { ArrowLeft, IdCard, Lock, Plus, Printer, Upload, Users } from 'lucide-react';
import { borrowerQrText, SECTOR_TEMPLATES, type Borrower, type Loan, type Organization, type Sanction } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { fmtDate } from '../lib/format';
import { ImportPanel } from './Import';
import { PersonPrivacy } from './Privacy';
import { BorrowerRisk } from './Insights';
import { PortalAccess } from './SelfService';
import { CardReader } from './PersonFromCard';
import { Alert, Badge, Button, Card, DataTable, Empty, EmptyState, Field, inputCls, PageHeader, QrImage, useLoad, confirmDialog, promptDialog, LockedButton } from '../ui';
import { usePlan } from '../lib/plan';

type Can = { manage: boolean; operate: boolean };

export function BorrowersPage({ id, go, can, org }: { id?: string; go: (r: Route) => void; can: Can; org: Organization }) {
  const t = SECTOR_TEMPLATES[org.sector];
  return id ? <BorrowerDetail id={id} go={go} can={can} /> : <BorrowerList go={go} can={can} label={t.borrowerLabel} groupLabel={t.groupLabel} />;
}

function BorrowerList({ go, can, label, groupLabel }: { go: (r: Route) => void; can: Can; label: string; groupLabel: string }) {
  const withImport = usePlan().has('importacion');
  const [search, setSearch] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const list = useLoad(() => api<{ items: Borrower[]; total: number }>(`/borrowers${qs({ search, blocked: blocked ? 'true' : '', pageSize: 200 })}`), [search, blocked]);
  const [f, setF] = useState({ code: '', fullName: '', groupName: '', email: '', phone: '' });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/borrowers', { body: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
      setF({ code: '', fullName: '', groupName: '', email: '', phone: '' });
      setCreating(false);
      list.reload();
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    }
  }

  return (
    <>
      <PageHeader
        title="Personas"
        actions={
          <>
            {can.manage &&
              (withImport ? (
                <Button variant="secondary" onClick={() => setImporting(!importing)}>
                  <Upload size={16} /> Importar
                </Button>
              ) : (
                <LockedButton feature="importacion" manage>
                  Importar
                </LockedButton>
              ))}
            {can.operate && (
              <Button variant="secondary" onClick={() => setReading(!reading)}>
                <IdCard size={16} /> Leer carnet
              </Button>
            )}
            {can.operate && (
              <Button onClick={() => setCreating(!creating)}>
                <Plus size={16} /> {label}
              </Button>
            )}
          </>
        }
      />
      {msg && <div className="mb-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      {reading && <div className="mb-4"><CardReader groupLabel={groupLabel} onPerson={(p) => p.id && go({ page: 'personas', id: p.id })} onClose={() => setReading(false)} /></div>}
      {importing && withImport && <ImportPanel kind="personas" onClose={() => setImporting(false)} onDone={list.reload} />}
      {creating && (
        <Card className="mb-4">
          <form onSubmit={create} className="grid gap-3 md:grid-cols-3">
            <Field label="Código o documento">
              <input className={inputCls} required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
            </Field>
            <Field label="Nombre completo">
              <input className={inputCls} required value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
            </Field>
            <Field label={groupLabel}>
              <input className={inputCls} value={f.groupName} onChange={(e) => setF({ ...f, groupName: e.target.value })} />
            </Field>
            <Field label="Correo">
              <input className={inputCls} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
            <Field label="Teléfono">
              <input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </Field>
            <div className="flex items-end">
              <Button>Guardar</Button>
            </div>
          </form>
        </Card>
      )}
      <div className="mb-3 flex gap-2">
        <input className={inputCls} type="search" aria-label="Buscar personas" placeholder="Buscar por nombre, código o grupo" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 whitespace-nowrap text-sm">
          <input type="checkbox" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} /> Solo bloqueados
        </label>
      </div>
      <Card className="p-0">
        <DataTable
          caption={label}
          rows={list.data?.items}
          rowKey={(b) => b.id}
          onRowClick={(b) => go({ page: 'personas', id: b.id })}
          rowLabel={(b) => `Abrir a ${b.fullName}`}
          initialSort={{ key: 'nombre', dir: 'asc' }}
          empty={
            <EmptyState icon={Users} title={search || blocked ? 'Nadie coincide' : 'No hay personas registradas'}>
              {search || blocked ? 'Prueba con otra búsqueda.' : 'Agrégalas una por una, leyendo su carnet o importando un Excel.'}
            </EmptyState>
          }
          columns={[
            {
              key: 'nombre',
              header: 'Nombre',
              sort: (b) => b.fullName,
              cell: (b) => (
                <>
                  <span className="font-medium">{b.fullName}</span>
                  <span className="block text-xs text-ink-subtle">{b.code}</span>
                </>
              ),
            },
            { key: 'grupo', header: groupLabel, sort: (b) => b.groupName ?? '', cell: (b) => b.groupName ?? '—', hideOnMobile: true },
            { key: 'contacto', header: 'Contacto', cell: (b) => <span className="text-xs">{b.email ?? b.phone ?? '—'}</span>, hideOnMobile: true },
            {
              key: 'estado',
              header: 'Estado',
              sort: (b) => (b.blockedUntil ? 2 : b.openLoans ? 1 : 0),
              cell: (b) => (
                <span className="flex flex-wrap gap-1">
                  {b.openLoans ? <Badge tone="info">{b.openLoans} en préstamo</Badge> : null}
                  {b.blockedUntil && <Badge tone="danger" icon={<Lock size={12} aria-hidden />}>Bloqueado</Badge>}
                  {!b.openLoans && !b.blockedUntil && <span className="text-xs text-ink-subtle">—</span>}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}

function BorrowerDetail({ id, go, can }: { id: string; go: (r: Route) => void; can: Can }) {
  const { has } = usePlan();
  const d = useLoad(() => api<{ borrower: Borrower; loans: Loan[]; sanctions: Sanction[] }>(`/borrowers/${id}`), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  async function act(path: string, body?: unknown, method = 'POST') {
    try {
      await api(path, { method, body: body ?? {} });
      d.reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  if (d.error) return <Alert>{d.error}</Alert>;
  if (!d.data) return <p className="text-slate-500">Cargando…</p>;
  const { borrower: b, loans, sanctions } = d.data;
  return (
    <>
      <Button variant="ghost" className="no-print mb-2" onClick={() => go({ page: 'personas' })}>
        <ArrowLeft size={16} /> Personas
      </Button>
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col items-center text-center">
          <QrImage text={borrowerQrText(b.code)} size={160} />
          <div className="mt-2 font-bold">{b.fullName}</div>
          <div className="text-sm text-slate-500">
            {b.code} {b.groupName ? `· ${b.groupName}` : ''}
          </div>
          <Button variant="secondary" className="no-print mt-3" onClick={() => window.print()}>
            <Printer size={16} /> Imprimir carnet
          </Button>
        </Card>
        <Card className="md:col-span-2 space-y-3 text-sm">
          {b.blockedUntil ? (
            <Alert>Bloqueado hasta {fmtDate(b.blockedUntil)}. No puede recibir préstamos.</Alert>
          ) : (
            <Alert kind="ok">Puede recibir préstamos.</Alert>
          )}
          <div className="text-slate-600">
            {b.email ?? 'Sin correo'} · {b.phone ?? 'Sin teléfono'}
          </div>
          {b.cardCode && (
            <div className="text-slate-600">
              Carnet {b.cardCode}{' '}
              {can.operate && (
                <button className="no-print font-medium text-brand-700 underline" onClick={async () => (await confirmDialog('¿Quitar este carnet? La persona seguirá registrada.')) && act(`/borrowers/${b.id}`, { cardCode: null }, 'PATCH')}>
                  Quitar
                </button>
              )}
            </div>
          )}
          {can.manage && (
            <div className="no-print flex flex-wrap gap-2">
              <Button variant="secondary" onClick={async () => { const r = await promptDialog({ title: `Bloquear a ${b.fullName}`, description: 'No podrá recibir préstamos mientras dure el bloqueo.', fields: [{ name: 'days', label: 'Días de bloqueo', type: 'number', defaultValue: '7', min: 1, required: true }, { name: 'reason', label: 'Motivo', required: true }], confirmLabel: 'Bloquear', danger: true }); if (r) act('/sanctions', { borrowerId: b.id, kind: 'bloqueo', reason: r.reason, days: Number(r.days) }); }}>
                <Lock size={16} /> Bloquear
              </Button>
              <Button variant="secondary" onClick={async () => { const r = await promptDialog({ title: `Advertencia para ${b.fullName}`, fields: [{ name: 'reason', label: 'Motivo de la advertencia', required: true }], confirmLabel: 'Registrar advertencia' }); if (r) act('/sanctions', { borrowerId: b.id, kind: 'advertencia', reason: r.reason }); }}>
                Advertencia
              </Button>
            </div>
          )}
          {/* Piezas de secciones del plan: si no están incluidas no se muestran (la ficha sigue completa) */}
          {can.operate && has('inteligencia') && <BorrowerRisk id={b.id} />}
          {can.operate && b.isActive && has('autoservicio') && <PortalAccess borrowerId={b.id} />}
          {can.operate && has('habeas_data') && b.code.startsWith('ANON-') === false && <PersonPrivacy id={b.id} name={b.fullName} manage={can.manage} onChange={d.reload} />}
          {msg && <Alert>{msg}</Alert>}
          <div>
            <h3 className="mb-1 font-semibold">Sanciones</h3>
            {sanctions.length === 0 ? (
              <p className="text-slate-500">Ninguna.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {sanctions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-1.5">
                    <div>
                      <span className="font-medium capitalize">{s.kind}</span>: {s.reason}
                      <div className="text-xs text-slate-500">
                        {fmtDate(s.startsAt)} {s.endsAt ? `→ ${fmtDate(s.endsAt)}` : ''} {s.liftedAt ? '· levantada' : ''}
                      </div>
                    </div>
                    {can.manage && !s.liftedAt && s.kind === 'bloqueo' && (
                      <Button variant="ghost" onClick={() => act(`/sanctions/${s.id}/lift`)}>
                        Levantar
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
      <Card className="mt-4">
        <h2 className="mb-2 font-semibold">Préstamos</h2>
        {loans.length === 0 ? (
          <Empty>Nunca ha pedido nada prestado.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {loans.map((l) => (
              <li key={l.id} className="flex justify-between py-2">
                <button className="text-left" onClick={() => go({ page: 'activos', id: l.assetId })}>
                  <div className="font-medium">{l.assetName}</div>
                  <div className="text-xs text-slate-500">{l.assetCode}</div>
                </button>
                <div className={`text-right text-xs ${l.isOverdue ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>
                  {fmtDate(l.checkedOutAt)} → {l.returnedAt ? fmtDate(l.returnedAt) : `vence ${fmtDate(l.dueAt)}`}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
