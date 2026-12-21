import { useState } from 'react';
import { DoorClosed, DoorOpen, Trash2 } from 'lucide-react';
import type { DoorResult, Locker, LockerDoor, LockerOpening, Site } from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Button, Card, Empty, Field, inputCls, useLoad, confirmDialog } from '../ui';
import { Once } from './Integrations';
import { AssetPick } from './Pickers';

const REASON = { prestamo: 'Préstamo', devolucion: 'Devolución', manual: 'Apertura manual' };

/** Lockers: qué hay en cada puerta, abrir a mano y quién abrió. */
export function LockersCard({ sites, manage }: { sites: Site[]; manage: boolean }) {
  const list = useLoad(() => api<{ items: Locker[] }>('/lockers'));
  const log = useLoad(() => api<{ items: LockerOpening[] }>('/lockers/openings'));
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    try {
      const text = await fn();
      setMsg(text ? { kind: 'ok', text } : null);
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
    list.reload();
    log.reload();
  };
  const open = (d: LockerDoor) =>
    run(async () => {
      const r = await api<DoorResult>(`/lockers/doors/${d.id}/open`, { method: 'POST' });
      if (!r.opened) throw new Error(`La puerta ${r.door} no respondió. Revisa el locker.`);
      return `Se abrió la puerta ${r.door}.`;
    });
  return (
    <Card className="mt-4 space-y-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Lockers inteligentes</h2>
        {manage && <Button variant="secondary" onClick={() => setCreating(!creating)}>{creating ? 'Cerrar' : 'Agregar locker'}</Button>}
      </div>
      {secret && <Once label="Con este secreto tu locker comprueba que la orden de abrir viene de Kustodia." value={secret} onClose={() => setSecret(null)} />}
      {creating && (
        <NewLocker sites={sites} onSave={(body) => run(async () => {
          setSecret((await api<{ secret: string | null }>('/lockers', { body })).secret);
          setCreating(false);
        })} />
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {list.data?.items.length === 0 && !creating && <Empty>Pon un activo en cada puerta y el kiosco la abre cuando alguien muestra su carnet.</Empty>}
      {list.data?.items.map((l) => (
        <section key={l.id}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-medium">{l.name} <span className="font-normal text-slate-500">· {l.siteName}{l.driver === 'simulado' ? ' · simulado' : ''}</span></h3>
            {manage && <Button variant="ghost" aria-label={`Borrar ${l.name}`} onClick={async () => (await confirmDialog(`¿Borrar el locker ${l.name} y su registro de aperturas?`)) && run(() => api(`/lockers/${l.id}`, { method: 'DELETE' }))}><Trash2 size={16} /></Button>}
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {l.doors.map((d) => (
              <li key={d.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium">{d.full || !d.assetId ? <DoorClosed size={16} /> : <DoorOpen size={16} />} Puerta {d.number}</span>
                  <Button variant="ghost" className="px-2 py-1" onClick={async () => (await confirmDialog(`¿Abrir la puerta ${d.number} de ${l.name}?`)) && open(d)}>Abrir</Button>
                </div>
                {d.assetId ? (
                  <div className="flex items-center justify-between gap-2">
                    <span>{d.assetName} <span className="text-xs text-slate-500">{d.full ? 'dentro' : 'prestado'}</span></span>
                    {manage && <button className="text-xs text-slate-500 underline" onClick={() => run(() => api(`/lockers/doors/${d.id}`, { method: 'PATCH', body: { assetId: null } }))}>Quitar</button>}
                  </div>
                ) : manage ? (
                  <AssetPick value={null} filter={{ siteId: l.siteId }} onPick={(a) => a && run(() => api(`/lockers/doors/${d.id}`, { method: 'PATCH', body: { assetId: a.id } }))} />
                ) : (
                  <span className="text-slate-500">Vacía</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {(log.data?.items.length ?? 0) > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Últimas aperturas</summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {log.data!.items.map((o) => (
              <li key={o.id} className="py-2">
                {REASON[o.reason]} en {o.lockerName}, puerta {o.door}{o.assetName ? `: ${o.assetName}` : ''}{o.who ? `, ${o.who}` : ''}
                <span className="block text-xs text-slate-500">{fmtDate(o.at)}{o.ok === false ? ` · no abrió: ${o.error}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function NewLocker({ sites, onSave }: { sites: Site[]; onSave: (b: object) => void }) {
  const [f, setF] = useState({ name: '', siteId: sites[0]?.id ?? '', doors: '8', driver: 'simulado', url: '' });
  return (
    <form
      className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name: f.name, siteId: f.siteId || undefined, doors: Number(f.doors), driver: f.driver, ...(f.driver === 'http' ? { url: f.url } : {}) });
      }}
    >
      <Field label="Nombre"><input className={inputCls} required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Sede"><select className={inputCls} value={f.siteId} onChange={(e) => setF({ ...f, siteId: e.target.value })}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Puertas"><input className={inputCls} type="number" min={1} max={100} required value={f.doors} onChange={(e) => setF({ ...f, doors: e.target.value })} /></Field>
      <Field label="Conexión">
        <select className={inputCls} value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })}>
          <option value="simulado">Simulado, para probar</option>
          <option value="http">Locker con controlador web</option>
        </select>
      </Field>
      {f.driver === 'http' && <div className="sm:col-span-2"><Field label="Dirección del controlador"><input className={inputCls} type="url" required placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field></div>}
      <div><Button>Crear locker</Button></div>
    </form>
  );
}
