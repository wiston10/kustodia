import { useState } from 'react';
import { Building2, Plus, Truck, X } from 'lucide-react';
import type { Site, Transfer } from '@kustodia/shared';
import type { Route } from '../App';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Button, Card, Empty, Field, inputCls, LockedCard, PageHeader, useLoad } from '../ui';
import { usePlan } from '../lib/plan';
import { LockersCard } from './Lockers';
import { AssetPick, type Picked } from './Pickers';

const TRANSFER_LABEL: Record<Transfer['status'], string> = { en_transito: 'En camino', recibido: 'Recibido', cancelado: 'Cancelado' };
const TRANSFER_COLOR: Record<Transfer['status'], string> = {
  en_transito: 'bg-violet-100 text-violet-800',
  recibido: 'bg-emerald-100 text-emerald-800',
  cancelado: 'bg-slate-200 text-slate-600',
};

export const useSites = () => useLoad(() => api<{ items: Site[] }>('/sites'));

/** Sedes de la organización y traslados de activos entre ellas. */
export function SitesPage({ go, can }: { go: (r: Route) => void; can: { manage: boolean; operate: boolean } }) {
  const { has } = usePlan();
  const multi = has('multisede');
  const sites = useSites();
  // Sin varias sedes en el plan no se piden traslados (la API respondería «no incluido»)
  const transfers = useLoad(() => (multi ? api<{ items: Transfer[] }>('/transfers') : Promise.resolve({ items: [] as Transfer[] })), [multi]);
  const [creating, setCreating] = useState(false);
  const active = sites.data?.items.filter((s) => s.isActive) ?? [];
  const refresh = () => (sites.reload(), transfers.reload());
  return (
    <>
      <PageHeader
        title={multi ? 'Sedes y traslados' : 'Sede'}
        actions={
          can.operate &&
          multi &&
          active.length > 1 && (
            <Button onClick={() => setCreating(!creating)}>
              <Truck size={16} /> Nuevo traslado
            </Button>
          )
        }
      />
      {creating && <NewTransfer sites={active} onDone={() => (setCreating(false), refresh())} />}
      <div className="grid gap-4 md:grid-cols-3">
        <SitesCard sites={sites.data?.items ?? []} manage={can.manage} onChange={refresh} />
        {multi ? (
        <Card className="md:col-span-2">
          <h2 className="mb-2 font-semibold">Traslados</h2>
          {(sites.error || transfers.error) && <Alert>{sites.error ?? transfers.error}</Alert>}
          {transfers.data?.items.length === 0 && (
            <Empty>{active.length > 1 ? 'Aún no hay traslados.' : 'Crea una segunda sede para poder trasladar activos entre ellas.'}</Empty>
          )}
          <ul className="divide-y divide-slate-100">
            {transfers.data?.items.map((t) => (
              <TransferRow key={t.id} t={t} operate={can.operate} go={go} onChange={refresh} />
            ))}
          </ul>
        </Card>
        ) : (
          <div className="md:col-span-2">
            <LockedCard feature="multisede" manage={can.manage} />
          </div>
        )}
      </div>
      {can.operate &&
        active.length > 0 &&
        (has('lockers') ? (
          <LockersCard sites={active} manage={can.manage} />
        ) : (
          <div className="mt-4">
            <LockedCard feature="lockers" manage={can.manage} />
          </div>
        ))}
    </>
  );
}

function SitesCard({ sites, manage, onChange }: { sites: Site[]; manage: boolean; onChange: () => void }) {
  const [f, setF] = useState({ name: '', address: '' });
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(path: string, opts: { method?: string; body: unknown }) {
    try {
      await api(path, opts);
      setError(null);
      setF({ name: '', address: '' });
      setEditing(null);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="self-start text-sm md:col-span-1">
      <h2 className="mb-2 font-semibold">Sedes</h2>
      <ul className="mb-3 divide-y divide-slate-100">
        {sites.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 py-2">
            <div className={s.isActive ? '' : 'text-slate-500'}>
              <div className="flex items-center gap-2 font-medium">
                <Building2 size={14} className="shrink-0" /> {s.name}
              </div>
              <div className="text-xs text-slate-500">
                {s.isActive ? `${s.assets ?? 0} activos` : 'Cerrada'}
                {s.address ? ` · ${s.address}` : ''}
              </div>
            </div>
            {manage && (
              <div className="flex shrink-0">
                {s.isActive && (
                  <Button variant="ghost" className="px-2" onClick={() => (setEditing(s.id), setF({ name: s.name, address: s.address ?? '' }))}>
                    Editar
                  </Button>
                )}
                <Button variant="ghost" className="px-2" onClick={() => run(`/sites/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } })}>
                  {s.isActive ? 'Cerrar' : 'Reabrir'}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {manage && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(editing ? `/sites/${editing}` : '/sites', { method: editing ? 'PATCH' : 'POST', body: f });
          }}
        >
          <input className={inputCls} aria-label="Nombre de la sede" placeholder="Nombre de la sede" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className={inputCls} aria-label="Dirección" placeholder="Dirección (opcional)" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          <div className="flex gap-2">
            <Button>{editing ? 'Guardar' : <><Plus size={16} /> Agregar sede</>}</Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={() => (setEditing(null), setF({ name: '', address: '' }))}>
                Cancelar
              </Button>
            )}
          </div>
        </form>
      )}
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Card>
  );
}

function NewTransfer({ sites, onDone }: { sites: Site[]; onDone: () => void }) {
  const [from, setFrom] = useState(sites[0]?.id ?? '');
  const [to, setTo] = useState(sites[1]?.id ?? '');
  const [assets, setAssets] = useState<Picked[]>([]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/transfers', { body: { toSiteId: to, assetCodes: assets.map((a) => a.detail), notes } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="mb-4">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
        <Field label="Sale de">
          <select className={inputCls} value={from} onChange={(e) => (setFrom(e.target.value), setAssets([]))}>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Va para">
          <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
            {sites.map((s) => <option key={s.id} value={s.id} disabled={s.id === from}>{s.name}</option>)}
          </select>
        </Field>
        <div className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Activos ({assets.length})</span>
          {/* La llave vacía el buscador después de cada elección, para agregar varios seguidos */}
          <AssetPick key={`${from}-${assets.length}`} value={null} filter={{ siteId: from, status: 'disponible' }} onPick={(a) => a && !assets.some((x) => x.id === a.id) && setAssets([...assets, a])} />
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {assets.map((a) => (
              <li key={a.id}>
                <button type="button" className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-xs" onClick={() => setAssets(assets.filter((x) => x.id !== a.id))}>
                  {a.title} ({a.detail}) <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <Field label="Observaciones">
          <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Quién lo lleva, guía, etc." />
        </Field>
        <div className="flex items-center gap-3 md:col-span-2">
          <Button disabled={!assets.length || from === to}>Despachar</Button>
          {from === to && <span className="text-xs text-amber-700">Elige una sede de destino distinta.</span>}
          {error && <Alert>{error}</Alert>}
        </div>
      </form>
    </Card>
  );
}

function TransferRow({ t, operate, go, onChange }: { t: Transfer; operate: boolean; go: (r: Route) => void; onChange: () => void }) {
  const waiting = t.items.filter((i) => !i.receivedAt);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const open = t.status === 'en_transito';
  const arriving = waiting.filter((i) => !missing.includes(i.code));
  async function act(path: string, body: unknown) {
    try {
      await api(`/transfers/${t.id}/${path}`, { body });
      setError(null);
      setMissing([]);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-medium">{t.fromName} → {t.toName}</div>
          <div className="text-xs text-slate-500">
            {fmtDate(t.createdAt)}{t.createdByName ? ` · por ${t.createdByName}` : ''}{t.notes ? ` · ${t.notes}` : ''}
          </div>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TRANSFER_COLOR[t.status]}`}>{TRANSFER_LABEL[t.status]}</span>
      </div>
      <ul className="space-y-1">
        {t.items.map((i) => (
          <li key={i.assetId} className="flex items-center gap-2">
            {open && operate && !i.receivedAt && (
              <input
                type="checkbox"
                aria-label={`Llegó ${i.name}`}
                checked={!missing.includes(i.code)}
                onChange={(e) => setMissing(e.target.checked ? missing.filter((c) => c !== i.code) : [...missing, i.code])}
              />
            )}
            <button className="text-left text-brand-700" onClick={() => go({ page: 'activos', id: i.assetId })}>{i.name}</button>
            <span className="text-xs text-slate-500">{i.code}{i.receivedAt ? ` · llegó ${fmtDate(i.receivedAt)}` : t.status === 'cancelado' ? ' · no salió' : ''}</span>
          </li>
        ))}
      </ul>
      {open && operate && (
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!arriving.length} onClick={() => act('receive', { assetCodes: arriving.map((i) => i.code) })}>
            Recibir {arriving.length === waiting.length ? 'todo' : `${arriving.length} de ${waiting.length}`}
          </Button>
          <Button variant="ghost" onClick={() => act('cancel', {})}>Cancelar lo pendiente</Button>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
    </li>
  );
}
