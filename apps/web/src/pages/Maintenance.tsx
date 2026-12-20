import { useState } from 'react';
import { Wrench } from 'lucide-react';
import type { Asset, MaintenanceRecord } from '@kustodia/shared';
import type { Route } from '../App';
import { PhotoInput, PhotoStrip } from '../capture';
import { api } from '../lib/api';
import { CONDITION_LABEL, fmtCop, fmtDate } from '../lib/format';
import { Alert, Button, Card, Field, inputCls, useLoad } from '../ui';

/** Historial de mantenimiento del activo, con costos, y los formularios para abrirlo y cerrarlo. */
export function MaintenanceSection({ asset, open, operate, onChange, go }: {
  asset: Asset;
  open: MaintenanceRecord | null;
  operate: boolean;
  onChange: () => void;
  go: (r: Route) => void;
}) {
  const list = useLoad(() => api<{ items: MaintenanceRecord[]; totalCost: number }>(`/assets/${asset.id}/maintenance`), [asset.id, open?.id, asset.status]);
  const [form, setForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ reason: '', kind: 'correctivo', provider: '', photos: [] as string[] });
  const [c, setC] = useState({ resolution: '', cost: '', provider: '', condition: 'bueno' });

  async function send(e: React.FormEvent, path: string, body: unknown) {
    e.preventDefault();
    try {
      await api(path, { body });
      setForm(false);
      setError(null);
      setF({ reason: '', kind: 'correctivo', provider: '', photos: [] });
      setC({ resolution: '', cost: '', provider: '', condition: 'bueno' });
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="mt-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Mantenimiento {list.data?.totalCost ? <span className="font-normal text-slate-500">· {fmtCop(list.data.totalCost)} en total</span> : null}</h2>
        {operate && (asset.status === 'disponible' || open) && (
          <Button variant="secondary" className="no-print" onClick={() => setForm(!form)}>
            <Wrench size={16} /> {open ? 'Terminar mantenimiento' : 'Enviar a mantenimiento'}
          </Button>
        )}
      </div>
      {form && !open && (
        <form className="no-print grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(e) => send(e, `/assets/${asset.id}/maintenance`, f)}>
          <Field label="¿Qué necesita?"><input className={inputCls} required minLength={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Field label="Tipo">
            <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="correctivo">Arreglar un daño</option>
              <option value="preventivo">Preventivo</option>
            </select>
          </Field>
          <Field label="Taller o responsable"><input className={inputCls} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} /></Field>
          <PhotoInput label="Fotos" photos={f.photos} onChange={(photos) => setF({ ...f, photos })} />
          <Button className="sm:col-span-2">Enviar a mantenimiento</Button>
        </form>
      )}
      {form && open && (
        <form
          className="no-print grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
          onSubmit={(e) => send(e, `/maintenance/${open.id}/close`, { resolution: c.resolution, condition: c.condition, provider: c.provider, ...(c.cost ? { cost: Number(c.cost) } : {}) })}
        >
          <Field label="¿Qué se hizo?"><input className={inputCls} required minLength={3} value={c.resolution} onChange={(e) => setC({ ...c, resolution: e.target.value })} /></Field>
          <Field label="Costo"><input className={inputCls} type="number" min={0} value={c.cost} onChange={(e) => setC({ ...c, cost: e.target.value })} /></Field>
          <Field label="Taller o responsable"><input className={inputCls} placeholder={open.provider ?? ''} value={c.provider} onChange={(e) => setC({ ...c, provider: e.target.value })} /></Field>
          <Field label="Quedó en estado">
            <select className={inputCls} value={c.condition} onChange={(e) => setC({ ...c, condition: e.target.value })}>
              {Object.entries(CONDITION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Button className="sm:col-span-2">Guardar y dejar disponible</Button>
        </form>
      )}
      {(error || list.error) && <Alert>{error ?? list.error}</Alert>}
      {list.data?.items.length === 0 && <p className="text-slate-500">Nunca ha estado en mantenimiento.</p>}
      <ul className="divide-y divide-slate-100">
        {list.data?.items.map((m) => (
          <li key={m.id} className="space-y-1 py-2">
            <div className="flex justify-between gap-2">
              <span className="font-medium">{m.reason}</span>
              <span className="shrink-0 text-xs text-slate-500">{m.closedAt ? (m.cost !== null ? fmtCop(m.cost) : 'Sin costo') : 'En curso'}</span>
            </div>
            <div className="text-xs text-slate-500">
              {m.kind === 'preventivo' ? 'Preventivo · ' : ''}{fmtDate(m.openedAt)}{m.closedAt ? ` – ${fmtDate(m.closedAt)}` : ''}{m.provider ? ` · ${m.provider}` : ''}
              {m.loanId && <button className="ml-2 font-medium text-brand-700 underline" onClick={() => go({ page: 'prestamos', id: m.loanId! })}>Ver el préstamo</button>}
            </div>
            {m.resolution && <div>{m.resolution}</div>}
            {m.photos.length > 0 && <PhotoStrip photos={m.photos} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}
