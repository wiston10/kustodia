import { useState } from 'react';
import { ArrowLeft, IdCard, Lock, Plus, Printer, Upload } from 'lucide-react';
import { borrowerQrText, SECTOR_TEMPLATES, type Borrower, type Loan, type Organization, type Sanction } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { fmtDate } from '../lib/format';
import { ImportPanel } from './Import';
import { PersonPrivacy } from './Privacy';
import { BorrowerRisk } from './Insights';
import { PortalAccess } from './SelfService';
import { CardReader } from './PersonFromCard';
import { Alert, Button, Card, Empty, Field, inputCls, PageHeader, QrImage, useLoad } from '../ui';

type Can = { manage: boolean; operate: boolean };

export function BorrowersPage({ id, go, can, org }: { id?: string; go: (r: Route) => void; can: Can; org: Organization }) {
  const t = SECTOR_TEMPLATES[org.sector];
  return id ? <BorrowerDetail id={id} go={go} can={can} /> : <BorrowerList go={go} can={can} label={t.borrowerLabel} groupLabel={t.groupLabel} />;
}

function BorrowerList({ go, can, label, groupLabel }: { go: (r: Route) => void; can: Can; label: string; groupLabel: string }) {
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
            {can.manage && (
              <Button variant="secondary" onClick={() => setImporting(!importing)}>
                <Upload size={16} /> Importar
              </Button>
            )}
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
      {importing && <ImportPanel kind="personas" onClose={() => setImporting(false)} onDone={list.reload} />}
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
        <input className={inputCls} placeholder="Buscar por nombre, código o grupo" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 whitespace-nowrap text-sm">
          <input type="checkbox" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} /> Solo bloqueados
        </label>
      </div>
      <Card className="p-0">
        {list.data?.items.length === 0 && <Empty>No hay personas registradas.</Empty>}
        <ul className="divide-y divide-slate-100">
          {list.data?.items.map((b) => (
            <li key={b.id}>
              <button className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50" onClick={() => go({ page: 'personas', id: b.id })}>
                <div>
                  <div className="font-medium">{b.fullName}</div>
                  <div className="text-xs text-slate-500">
                    {b.code} {b.groupName ? `· ${b.groupName}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {b.openLoans ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">{b.openLoans} en préstamo</span> : null}
                  {b.blockedUntil && (
                    <span className="flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-rose-800">
                      <Lock size={12} /> Bloqueado
                    </span>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function BorrowerDetail({ id, go, can }: { id: string; go: (r: Route) => void; can: Can }) {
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
                <button className="no-print font-medium text-brand-700 underline" onClick={() => confirm('¿Quitar este carnet? La persona seguirá registrada.') && act(`/borrowers/${b.id}`, { cardCode: null }, 'PATCH')}>
                  Quitar
                </button>
              )}
            </div>
          )}
          {can.manage && (
            <div className="no-print flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => { const days = Number(prompt('¿Cuántos días de bloqueo?', '7')); const reason = days && prompt('Motivo'); if (days && reason) act('/sanctions', { borrowerId: b.id, kind: 'bloqueo', reason, days }); }}>
                <Lock size={16} /> Bloquear
              </Button>
              <Button variant="secondary" onClick={() => { const reason = prompt('Motivo de la advertencia'); if (reason) act('/sanctions', { borrowerId: b.id, kind: 'advertencia', reason }); }}>
                Advertencia
              </Button>
            </div>
          )}
          {can.operate && <BorrowerRisk id={b.id} />}
          {can.operate && b.isActive && <PortalAccess borrowerId={b.id} />}
          {can.operate && b.code.startsWith('ANON-') === false && <PersonPrivacy id={b.id} name={b.fullName} manage={can.manage} onChange={d.reload} />}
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
