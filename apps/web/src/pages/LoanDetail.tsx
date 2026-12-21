import { useState } from 'react';
import { ArrowLeft, CalendarClock, Printer } from 'lucide-react';
import { DAMAGE_LABEL, type Loan } from '@kustodia/shared';
import type { Route } from '../App';
import { PhotoStrip } from '../capture';
import { api } from '../lib/api';
import { CONDITION_LABEL, fmtDate } from '../lib/format';
import { Alert, Button, Card, Field, inputCls, LockedButton, useLoad } from '../ui';
import { usePlan } from '../lib/plan';

/** Acta del préstamo: cómo salió, cómo volvió, fotos, daños y firma. */
export function LoanDetail({ id, go, canOperate, canManage = false }: { id: string; go: (r: Route) => void; canOperate: boolean; canManage?: boolean }) {
  const withRenewals = usePlan().has('renovaciones');
  const { data: l, error, reload } = useLoad(() => api<Loan>(`/loans/${id}`), [id]);
  if (error) return <Alert>{error}</Alert>;
  if (!l) return <p className="text-slate-500">Cargando…</p>;
  return (
    <>
      <div className="no-print mb-2 flex justify-between">
        <Button variant="ghost" onClick={() => go({ page: 'prestamos' })}>
          <ArrowLeft size={16} /> Préstamos
        </Button>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer size={16} /> Imprimir acta
        </Button>
      </div>
      <Card className="mb-4 text-sm">
        <h1 className="text-lg font-bold">Acta de préstamo</h1>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <span className="text-slate-500">Activo: </span>
            <button className="font-medium text-brand-700" onClick={() => go({ page: 'activos', id: l.assetId })}>{l.assetName}</button> ({l.assetCode})
          </div>
          <div>
            <span className="text-slate-500">Persona: </span>
            <button className="font-medium text-brand-700" onClick={() => go({ page: 'personas', id: l.borrowerId })}>{l.borrowerName}</button> ({l.borrowerCode})
          </div>
          <div><span className="text-slate-500">Vencimiento: </span>{fmtDate(l.dueAt)}</div>
          {canOperate && !l.returnedAt &&
            (withRenewals ? (
              <Renew loan={l} onDone={reload} />
            ) : (
              <div className="no-print">
                <LockedButton feature="renovaciones" manage={canManage}>
                  Renovar
                </LockedButton>
              </div>
            ))}
          {l.isOverdue && <div className="font-semibold text-rose-700">Vencido sin devolver</div>}
        </div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3 text-sm">
          <h2 className="font-semibold">Entrega · {fmtDate(l.checkedOutAt)}</h2>
          <p>Estado: <b>{CONDITION_LABEL[l.conditionOut]}</b></p>
          {l.notesOut && <p>{l.notesOut}</p>}
          <PhotoStrip photos={l.photosOut} />
          {l.personPhoto && (
            <div>
              <p className="mb-1 text-slate-500">Quien recogió</p>
              <PhotoStrip photos={[l.personPhoto]} />
            </div>
          )}
          {l.signatureOut ? (
            <figure className="rounded-lg border border-slate-200 p-2">
              <img src={l.signatureOut} alt={`Firma de ${l.borrowerName}`} className="mx-auto max-h-28" />
              <figcaption className="border-t border-slate-200 pt-1 text-center text-xs text-slate-500">Recibí: {l.borrowerName}</figcaption>
            </figure>
          ) : (
            <p className="text-slate-500">Sin firma.</p>
          )}
        </Card>
        <Card className="space-y-3 text-sm">
          <h2 className="font-semibold">Devolución · {l.returnedAt ? fmtDate(l.returnedAt) : 'pendiente'}</h2>
          {l.returnedAt && (
            <>
              <p>Estado: <b>{CONDITION_LABEL[l.conditionIn ?? l.conditionOut]}</b></p>
              {l.damages.length > 0 && <Alert kind="warn">Daños: {l.damages.map((d) => DAMAGE_LABEL[d]).join(', ')}.</Alert>}
              {l.notesIn && <p>{l.notesIn}</p>}
              <PhotoStrip photos={l.photosIn} />
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function Renew({ loan, onDone }: { loan: Loan; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [dueAt, setDueAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/loans/${loan.id}/renew`, { body: { dueAt: new Date(dueAt).toISOString() } });
      setOpen(false);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  if (!open)
    return (
      <div className="no-print">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <CalendarClock size={16} /> Renovar
        </Button>
      </div>
    );
  return (
    <form onSubmit={save} className="no-print space-y-2">
      <Field label="Nueva fecha de devolución">
        <input className={inputCls} type="datetime-local" required value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button>Guardar</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
      </div>
      {error && <Alert>{error}</Alert>}
    </form>
  );
}
