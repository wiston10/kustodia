import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { AssetCategory, Loan, Reservation } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { calendarItems, itemsOn, monthDays, sameDay, toLocalInput, type CalendarItem } from '../lib/calendar';
import { Alert, Button, Card, Empty, Field, inputCls, LockedButton, PageHeader, useLoad, confirmDialog } from '../ui';
import { usePlan } from '../lib/plan';
import { AssetPick, BorrowerPick, type Picked } from './Pickers';

const WEEK = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const monthFmt = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
const timeFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const chip = (i: CalendarItem) => (i.overdue ? 'bg-rose-100 text-rose-800' : i.kind === 'reserva' ? 'bg-brand-100 text-brand-800' : 'bg-sky-100 text-sky-800');

export function CalendarPage({ go, can, asset: initial }: { go: (r: Route) => void; can: { operate: boolean; manage: boolean }; asset?: Picked }) {
  const withReservations = usePlan().has('reservas');
  const today = new Date();
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState(() => new Date(today.getFullYear(), today.getMonth(), today.getDate()));
  const [asset, setAsset] = useState<Picked | null>(initial ?? null);
  const [categoryId, setCategoryId] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));

  const days = useMemo(() => monthDays(month.getFullYear(), month.getMonth()), [month]);
  const to = new Date(days.at(-1)!.getFullYear(), days.at(-1)!.getMonth(), days.at(-1)!.getDate() + 1);
  const cal = useLoad(
    () => api<{ reservations: Reservation[]; loans: Loan[] }>(`/calendar${qs({ from: days[0].toISOString(), to: to.toISOString(), assetId: asset?.id, categoryId })}`),
    [month, asset?.id, categoryId]
  );
  const items = useMemo(() => (cal.data ? calendarItems(cal.data) : []), [cal.data]);
  const selected = itemsOn(items, day);
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  async function cancel(id: string) {
    if (!(await confirmDialog('¿Cancelar esta reserva?'))) return;
    try {
      await api(`/reservations/${id}/cancel`, { body: {} });
      setError(null);
      cal.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Calendario"
        description="Préstamos por vencer y reservas, día por día."
        actions={
          can.operate &&
          (withReservations ? (
            <Button onClick={() => setCreating(!creating)}>
              <Plus size={16} /> Reservar
            </Button>
          ) : (
            <LockedButton feature="reservas" manage={can.manage}>
              Reservar
            </LockedButton>
          ))
        }
      />
      {creating && withReservations && (
        <NewReservation
          day={day}
          asset={asset}
          onDone={(r) => {
            setCreating(false);
            const d = new Date(r.startsAt);
            setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
            setDay(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
            cal.reload();
          }}
        />
      )}
      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <AssetPick value={asset} onPick={setAsset} />
        <select className={inputCls} aria-label="Categoría" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Todas las categorías</option>
          {cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {(cal.error || error) && <Alert>{cal.error ?? error}</Alert>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-2 lg:col-span-2 md:p-4">
          <div className="mb-2 flex items-center justify-between">
            <Button variant="ghost" aria-label="Mes anterior" onClick={() => move(-1)}><ChevronLeft size={18} /></Button>
            <div className="font-semibold first-letter:uppercase">{monthFmt.format(month)}</div>
            <Button variant="ghost" aria-label="Mes siguiente" onClick={() => move(1)}><ChevronRight size={18} /></Button>
          </div>
          <div className="grid grid-cols-7 text-center text-xs font-medium text-slate-500">
            {WEEK.map((w) => <div key={w} className="py-1">{w}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg bg-slate-200">
            {days.map((d) => {
              const on = itemsOn(items, d);
              return (
                <button
                  key={d.getTime()}
                  onClick={() => setDay(d)}
                  aria-label={`${dayFmt.format(d)}, ${on.length} ocupaciones`}
                  className={`flex min-h-14 min-w-0 flex-col items-stretch gap-0.5 p-1 text-left md:min-h-24 ${sameDay(d, day) ? 'bg-brand-50 ring-2 ring-inset ring-brand-600' : 'bg-white hover:bg-slate-50'} ${d.getMonth() !== month.getMonth() ? 'text-slate-500' : ''}`}
                >
                  <span className={`text-xs ${sameDay(d, today) ? 'grid h-5 w-5 place-items-center rounded-full bg-brand-700 font-bold text-white' : ''}`}>{d.getDate()}</span>
                  {on.slice(0, 3).map((i) => (
                    <span key={i.id} className={`hidden truncate rounded px-1 text-[11px] md:block ${chip(i)}`}>{i.assetName}</span>
                  ))}
                  {on.length > 3 && <span className="hidden text-[11px] text-slate-500 md:block">+{on.length - 3} más</span>}
                  {on.length > 0 && <span className="mt-auto self-center rounded-full bg-brand-100 px-1.5 text-[10px] font-semibold text-brand-800 md:hidden">{on.length}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex gap-3 text-xs text-slate-600">
            {([['Reserva', 'bg-brand-100'], ['Préstamo', 'bg-sky-100'], ['Vencido', 'bg-rose-100']] as const).map(([l, c]) => (
              <span key={l} className="flex items-center gap-1"><span className={`h-3 w-3 rounded ${c}`} /> {l}</span>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="mb-2 font-semibold first-letter:uppercase">{dayFmt.format(day)}</h2>
          {selected.length === 0 ? (
            <Empty>Todo libre este día.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {selected.map((i) => (
                <li key={i.id} className="py-2">
                  <button className="text-left font-medium text-brand-700" onClick={() => go({ page: 'activos', id: i.assetId })}>{i.assetName}</button>
                  <span className={`ml-2 rounded px-1.5 text-xs ${chip(i)}`}>{i.overdue ? 'Vencido' : i.kind === 'reserva' ? 'Reserva' : 'Préstamo'}</span>
                  <div className="text-xs text-slate-500">{i.borrowerName} · {timeFmt.format(i.start)} – {i.overdue ? 'sin devolver' : timeFmt.format(i.end)}</div>
                  {i.reservation && can.operate && withReservations && (
                    <div className="mt-1 flex gap-1">
                      <Button
                        variant="secondary"
                        onClick={() => go({ page: 'escanear', preset: { assetCode: i.reservation!.assetCode!, borrowerCode: i.reservation!.borrowerCode!, dueAt: toLocalInput(i.end) } })}
                      >
                        Entregar
                      </Button>
                      <Button variant="ghost" onClick={() => cancel(i.id)}>Cancelar</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function NewReservation({ day, asset: initial, onDone }: { day: Date; asset: Picked | null; onDone: (r: Reservation) => void }) {
  const at = (h: number) => toLocalInput(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h));
  const [asset, setAsset] = useState(initial);
  const [borrower, setBorrower] = useState<Picked | null>(null);
  const [startsAt, setStart] = useState(at(8));
  const [endsAt, setEnd] = useState(at(10));
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!asset || !borrower) return setError('Elige el activo y la persona.');
    try {
      onDone(
        await api<Reservation>('/reservations', {
          body: { assetId: asset.id, borrowerId: borrower.id, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() },
        })
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="mb-4">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
        <div className="text-sm"><span className="mb-1 block font-medium text-slate-700">Activo</span><AssetPick value={asset} onPick={setAsset} /></div>
        <div className="text-sm"><span className="mb-1 block font-medium text-slate-700">Persona</span><BorrowerPick value={borrower} onPick={setBorrower} /></div>
        <Field label="Desde"><input className={inputCls} type="datetime-local" required value={startsAt} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Hasta"><input className={inputCls} type="datetime-local" required min={startsAt} value={endsAt} onChange={(e) => setEnd(e.target.value)} /></Field>
        <div className="flex items-center gap-3 md:col-span-2">
          <Button>Guardar reserva</Button>
          {error && <Alert>{error}</Alert>}
        </div>
      </form>
    </Card>
  );
}
