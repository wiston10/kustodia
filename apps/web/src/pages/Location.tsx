import { useState } from 'react';
import { ExternalLink, LocateFixed, MapPin, RadioTower, Trash2 } from 'lucide-react';
import { TRACKER_LABEL, type AssetPosition, type LocationSettings, type Tracker, type TrackerKind, type Zone } from '@kustodia/shared';
import type { Route } from '../App';
import { api } from '../lib/api';
import { fmtDate, relative } from '../lib/format';
import { here } from '../lib/geo';
import { Alert, Button, Card, Empty, Field, inputCls, PageHeader, useLoad, confirmDialog } from '../ui';
import { AssetPick, type Picked } from './Pickers';
import { Once } from './Integrations';

type Can = { manage: boolean };
const SOURCE = { entrega: 'al entregar', devolucion: 'al recibir', rastreador: 'por el rastreador', simulado: 'simulada' };
const mapUrl = (p: { lat: number; lng: number }) => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=16/${p.lat}/${p.lng}`;

export function LocationPage({ go, can }: { go: (r: Route) => void; can: Can }) {
  const assets = useLoad(() => api<{ items: AssetPosition[] }>('/location/assets'));
  const zones = useLoad(() => api<{ items: Zone[] }>('/zones'));
  const trackers = useLoad(() => api<{ items: Tracker[] }>('/trackers'));
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
      zones.reload();
      trackers.reload();
      assets.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const items = assets.data?.items ?? [];
  const out = items.filter((i) => i.outsideSince);
  return (
    <>
      <PageHeader title="Ubicación" actions={<Button variant="secondary" onClick={() => run(async () => {})}>Actualizar</Button>} />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {out.length > 0 && <div className="mb-3"><Alert>{out.length === 1 ? `${out[0].assetName} está fuera de las zonas permitidas.` : `${out.length} activos están fuera de las zonas permitidas.`}</Alert></div>}
      <div className="grid gap-4 md:grid-cols-5">
        <div className="space-y-4 md:col-span-3">
          <Plan zones={zones.data?.items ?? []} assets={items} />
          <Card className="p-0">
            {items.length === 0 && <Empty>Todavía no hay posiciones. Llegan de los rastreadores, o al entregar y recibir si lo enciendes.</Empty>}
            <ul className="divide-y divide-slate-100 text-sm">
              {items.map((p) => (
                <li key={p.assetId} className="flex items-start justify-between gap-2 px-4 py-3">
                  <div>
                    <button className="font-medium text-brand-700" onClick={() => go({ page: 'activos', id: p.assetId })}>{p.assetName}</button>
                    <span className="text-slate-500"> {p.holder ? `lo tiene ${p.holder}` : 'sin prestar'}</span>
                    <div className="text-xs text-slate-500">Vista {SOURCE[p.source]} el {fmtDate(p.at)}</div>
                    {p.outsideSince && <div className="text-xs font-semibold text-rose-700">Fuera de zona desde el {fmtDate(p.outsideSince)}</div>}
                  </div>
                  <a className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-700" href={mapUrl(p)} target="_blank" rel="noreferrer">Ver en el mapa <ExternalLink size={12} /></a>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-4 md:col-span-2">
          <ZonesCard zones={zones.data?.items ?? []} manage={can.manage} run={run} />
          <TrackersCard trackers={trackers.data?.items ?? []} manage={can.manage} run={run} />
          <SettingsCard manage={can.manage} />
        </div>
      </div>
    </>
  );
}

/** Croquis propio de zonas y activos: no manda coordenadas a un servicio de mapas. */
function Plan({ zones, assets }: { zones: Zone[]; assets: AssetPosition[] }) {
  if (!zones.length && !assets.length) return null;
  const W = 600, H = 320, PAD = 24;
  const all = [...zones.map((z) => ({ ...z, r: z.radiusM })), ...assets.map((a) => ({ ...a, r: 30 }))];
  const lat0 = all[0].lat;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const m = all.map((p) => ({ x: p.lng * kx, y: -p.lat * 110_574, r: p.r }));
  const x0 = Math.min(...m.map((p) => p.x - p.r)), x1 = Math.max(...m.map((p) => p.x + p.r));
  const y0 = Math.min(...m.map((p) => p.y - p.r)), y1 = Math.max(...m.map((p) => p.y + p.r));
  const k = Math.min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0));
  const px = (p: { x: number; y: number }) => ({ x: W / 2 + (p.x - (x0 + x1) / 2) * k, y: H / 2 + (p.y - (y0 + y1) / 2) * k });
  return (
    <Card className="p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Croquis con ${zones.length} zonas y ${assets.length} activos`}>
        {zones.map((z, i) => {
          const c = px(m[i]);
          return (
            <g key={z.id}>
              <circle cx={c.x} cy={c.y} r={Math.max(z.radiusM * k, 4)} className="fill-brand-100 stroke-brand-600" fillOpacity={0.5} />
              <text x={c.x} y={c.y - Math.max(z.radiusM * k, 4) - 5} textAnchor="middle" className="fill-slate-600 text-[12px]">{z.name}</text>
            </g>
          );
        })}
        {assets.map((a, i) => {
          const c = px(m[zones.length + i]);
          return (
            <circle key={a.assetId} cx={c.x} cy={c.y} r={6} strokeWidth={2} className={a.outsideSince ? 'fill-rose-600 stroke-white' : 'fill-brand-700 stroke-white'}>
              <title>{a.assetName}{a.outsideSince ? ' (fuera de zona)' : ''}</title>
            </circle>
          );
        })}
      </svg>
    </Card>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;

function ZonesCard({ zones, manage, run }: { zones: Zone[]; manage: boolean; run: Run }) {
  const EMPTY = { name: '', lat: '', lng: '', radiusM: '200' };
  const [f, setF] = useState(EMPTY);
  const [finding, setFinding] = useState<'no' | 'buscando' | 'fallo'>('no');
  async function locate() {
    setFinding('buscando');
    const p = await here(10_000);
    setFinding(p ? 'no' : 'fallo');
    if (p) setF((x) => ({ ...x, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) }));
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><MapPin size={18} className="text-brand-700" /> Zonas permitidas</h2>
      <ul className="divide-y divide-slate-100">
        {zones.map((z) => (
          <li key={z.id} className="flex items-center justify-between py-2">
            <span>{z.name} <span className="text-slate-500">· {z.radiusM} m a la redonda</span></span>
            {manage && <Button variant="ghost" aria-label={`Borrar ${z.name}`} onClick={async () => (await confirmDialog(`¿Borrar la zona ${z.name}?`)) && run(() => api(`/zones/${z.id}`, { method: 'DELETE' }))}><Trash2 size={16} /></Button>}
          </li>
        ))}
        {zones.length === 0 && <li className="py-2 text-slate-500">Sin zonas no hay avisos de salida.</li>}
      </ul>
      {manage && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api('/zones', { body: { name: f.name, lat: Number(f.lat), lng: Number(f.lng), radiusM: Number(f.radiusM) } });
              setF(EMPTY);
            });
          }}
        >
          <input className={inputCls} aria-label="Nombre de la zona" placeholder="Nombre, por ejemplo: Campus" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Latitud"><input className={inputCls} type="number" step="any" min={-90} max={90} required value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></Field>
            <Field label="Longitud"><input className={inputCls} type="number" step="any" min={-180} max={180} required value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} /></Field>
          </div>
          <Field label="Radio en metros"><input className={inputCls} type="number" min={30} max={100000} required value={f.radiusM} onChange={(e) => setF({ ...f, radiusM: e.target.value })} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={finding === 'buscando'} onClick={locate}><LocateFixed size={16} /> {finding === 'buscando' ? 'Buscando…' : 'Usar dónde estoy'}</Button>
            <Button>Crear zona</Button>
          </div>
          {finding === 'fallo' && <Alert kind="warn">No se pudo obtener la ubicación. Revisa el permiso del navegador o escribe las coordenadas.</Alert>}
        </form>
      )}
    </Card>
  );
}

function TrackersCard({ trackers, manage, run }: { trackers: Tracker[]; manage: boolean; run: Run }) {
  const [asset, setAsset] = useState<Picked | null>(null);
  const [kind, setKind] = useState<TrackerKind>('gps');
  const [token, setToken] = useState<string | null>(null);
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><RadioTower size={18} className="text-brand-700" /> Rastreadores</h2>
      {token && <Once label={`El rastreador reporta con POST a ${location.origin}/api/v1/trackers/ingest usando este token.`} value={token} onClose={() => setToken(null)} />}
      <ul className="divide-y divide-slate-100">
        {trackers.map((t) => (
          <li key={t.id} className="space-y-1 py-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-medium">{t.assetName}</div>
                <div className="text-xs text-slate-500">
                  {TRACKER_LABEL[t.kind]} · {t.lastSeenAt ? `reportó ${relative(t.lastSeenAt)}` : 'sin reportes'}{t.battery !== null ? ` · batería ${t.battery} %` : ''}
                </div>
              </div>
              {manage && <Button variant="ghost" aria-label={`Quitar rastreador de ${t.assetName}`} onClick={async () => (await confirmDialog('¿Quitar este rastreador?')) && run(() => api(`/trackers/${t.id}`, { method: 'DELETE' }))}><Trash2 size={16} /></Button>}
            </div>
            {manage && t.kind === 'simulado' && (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => run(() => api(`/trackers/${t.id}/simulate`, { body: { outside: false } }))}>Poner dentro</Button>
                <Button variant="secondary" onClick={() => run(() => api(`/trackers/${t.id}/simulate`, { body: { outside: true } }))}>Sacar de zona</Button>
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
            if (asset) run(async () => {
              setToken((await api<{ token: string | null }>('/trackers', { body: { assetId: asset.id, kind } })).token);
              setAsset(null);
            });
          }}
        >
          <AssetPick value={asset} onPick={setAsset} />
          <select className={inputCls} aria-label="Tipo de rastreador" value={kind} onChange={(e) => setKind(e.target.value as TrackerKind)}>
            {Object.entries(TRACKER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}{k === 'simulado' ? ' (para probar)' : ''}</option>)}
          </select>
          <Button disabled={!asset}>Agregar rastreador</Button>
          <p className="text-xs text-slate-500">Sirve cualquier rastreador o plataforma que pueda enviar su posición a una dirección web. Los AirTag no: Apple no ofrece esa salida.</p>
        </form>
      )}
    </Card>
  );
}

function SettingsCard({ manage }: { manage: boolean }) {
  const s = useLoad(() => api<LocationSettings>('/location/settings'));
  const [error, setError] = useState<string | null>(null);
  if (!s.data) return null;
  const save = (patch: Partial<LocationSettings>) => api('/location/settings', { method: 'PATCH', body: patch }).then(() => (setError(null), s.reload()), (e) => setError(e.message));
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="font-semibold">Ajustes de ubicación</h2>
      <fieldset disabled={!manage} className="space-y-2">
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={s.data.captureOnLoan} onChange={(e) => save({ captureOnLoan: e.target.checked })} /> Guardar dónde está este equipo al entregar y recibir</label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={s.data.alertEmail} onChange={(e) => save({ alertEmail: e.target.checked })} /> Avisar por correo a los administradores cuando algo salga de zona</label>
        <Field label="Conservar las posiciones">
          <select className={inputCls} value={s.data.retentionDays} onChange={(e) => save({ retentionDays: Number(e.target.value) })}>
            {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{d} días</option>)}
          </select>
        </Field>
      </fieldset>
      <p className="text-xs text-slate-500">Seguir un activo prestado también es seguir a quien lo lleva. Infórmalo en tu política de datos antes de usar rastreadores.</p>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}
