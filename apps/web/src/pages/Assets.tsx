import { useState } from 'react';
import { ArrowLeft, CalendarDays, Plus, Printer, Upload } from 'lucide-react';
import { assetQrText, RETIRE_LABEL, type RetireKind, type Asset, type AssetCategory, type AssetEvent, type Loan, type MaintenanceRecord, type Reservation, type Site } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { CONDITION_LABEL, fmtDate, STATUS_LABEL } from '../lib/format';
import { ImportPanel } from './Import';
import { MaintenanceSection } from './Maintenance';
import { assetOption } from './Pickers';
import { useSites } from './Sites';
import { Alert, Button, Card, Empty, Field, inputCls, PageHeader, QrImage, StatusBadge, useLoad } from '../ui';

type Can = { manage: boolean; operate: boolean };

export function AssetsPage({ id, go, can }: { id?: string; go: (r: Route) => void; can: Can }) {
  return id ? <AssetDetail id={id} go={go} can={can} /> : <AssetList go={go} can={can} />;
}

function AssetList({ go, can }: { go: (r: Route) => void; can: Can }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [labels, setLabels] = useState(false);
  const [siteId, setSiteId] = useState('');
  const sites = useSites();
  const manySites = (sites.data?.items.length ?? 0) > 1;
  const list = useLoad(() => api<{ items: Asset[]; total: number }>(`/assets${qs({ search, status, siteId, pageSize: 200 })}`), [search, status, siteId]);
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));

  if (labels && list.data) return <LabelSheet assets={list.data.items} onBack={() => setLabels(false)} />;

  return (
    <>
      <PageHeader
        title="Activos"
        actions={
          <>
            <Button variant="secondary" onClick={() => setLabels(true)}>
              <Printer size={16} /> Etiquetas
            </Button>
            {can.manage && (
              <Button variant="secondary" onClick={() => setImporting(!importing)}>
                <Upload size={16} /> Importar
              </Button>
            )}
            {can.manage && (
              <Button onClick={() => setCreating(!creating)}>
                <Plus size={16} /> Nuevo
              </Button>
            )}
          </>
        }
      />
      {importing && <ImportPanel kind="activos" onClose={() => setImporting(false)} onDone={() => (list.reload(), cats.reload())} />}
      {creating && cats.data && (
        <NewAsset
          categories={cats.data.items}
          sites={sites.data?.items.filter((s) => s.isActive) ?? []}
          onDone={(a) => {
            setCreating(false);
            list.reload();
            go({ page: 'activos', id: a.id });
          }}
        />
      )}
      <div className="mb-3 flex flex-wrap gap-2 sm:flex-nowrap">
        <input className={inputCls} placeholder="Buscar por nombre, código o serial" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={`${inputCls} max-w-44`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos (sin bajas)</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {manySites && (
          <select className={`${inputCls} max-w-44`} aria-label="Sede" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Todas las sedes</option>
            {sites.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      {list.error && <Alert>{list.error}</Alert>}
      <Card className="p-0">
        {list.data?.items.length === 0 && <Empty>Aún no hay activos. Crea el primero y pégale su QR.</Empty>}
        <ul className="divide-y divide-slate-100">
          {list.data?.items.map((a) => (
            <li key={a.id}>
              <button className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50" onClick={() => go({ page: 'activos', id: a.id })}>
                <div>
                  <div className="font-medium">{a.name}</div>
                  <div className="text-xs text-slate-500">
                    {a.code} · {a.categoryName ?? 'Sin categoría'} {manySites && a.siteName ? `· ${a.siteName}` : ''} {a.location ? `· ${a.location}` : ''}
                  </div>
                </div>
                <StatusBadge status={a.status} />
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function NewAsset({ categories, sites, onDone }: { categories: AssetCategory[]; sites: Site[]; onDone: (a: Asset) => void }) {
  const [f, setF] = useState({ name: '', categoryId: categories[0]?.id ?? '', code: '', brand: '', model: '', serial: '', location: '', siteId: '', value: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body = { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')), ...(f.value ? { value: Number(f.value) } : {}) };
      onDone(await api<Asset>('/assets', { body }));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="mb-4">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
        <Field label="Nombre">
          <input className={inputCls} required value={f.name} onChange={set('name')} placeholder="Portátil Lenovo T14" />
        </Field>
        <Field label="Categoría">
          <select className={inputCls} value={f.categoryId} onChange={set('categoryId')}>
            <option value="">Sin categoría</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Código" hint="Vacío = se genera solo (ej. PORT-0001).">
          <input className={inputCls} value={f.code} onChange={set('code')} />
        </Field>
        <Field label="Marca">
          <input className={inputCls} value={f.brand} onChange={set('brand')} />
        </Field>
        <Field label="Serial">
          <input className={inputCls} value={f.serial} onChange={set('serial')} />
        </Field>
        {sites.length > 1 && (
          <Field label="Sede">
            <select className={inputCls} value={f.siteId} onChange={set('siteId')}>
              <option value="">La mía o la principal</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Valor" hint="Sirve para calcular las pérdidas.">
          <input className={inputCls} type="number" min={0} value={f.value} onChange={set('value')} />
        </Field>
        <Field label="Ubicación">
          <input className={inputCls} value={f.location} onChange={set('location')} />
        </Field>
        <div className="md:col-span-3 flex items-center gap-3">
          <Button>Guardar</Button>
          {error && <Alert>{error}</Alert>}
        </div>
      </form>
    </Card>
  );
}

function LabelSheet({ assets, onBack }: { assets: Asset[]; onBack: () => void }) {
  return (
    <>
      <div className="no-print mb-4 flex gap-2">
        <Button variant="secondary" onClick={onBack}>
          <ArrowLeft size={16} /> Volver
        </Button>
        <Button onClick={() => window.print()}>
          <Printer size={16} /> Imprimir
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-3 md:grid-cols-4">
        {assets.map((a) => (
          <div key={a.id} className="flex flex-col items-center rounded border border-slate-300 bg-white p-2 text-center" style={{ breakInside: 'avoid' }}>
            <QrImage text={assetQrText(a.code)} size={110} />
            <div className="mt-1 text-xs font-bold">{a.code}</div>
            <div className="line-clamp-1 text-[10px] text-slate-600">{a.name}</div>
            <div className="text-[9px] text-slate-400">Kustodia</div>
          </div>
        ))}
      </div>
    </>
  );
}

const EVENT_LABEL: Record<string, string> = {
  CREADO: 'Registrado',
  ACTUALIZADO: 'Datos actualizados',
  PRESTADO: 'Prestado',
  DEVUELTO: 'Devuelto',
  MANTENIMIENTO_INICIO: 'Entró a mantenimiento',
  MANTENIMIENTO_FIN: 'Salió de mantenimiento',
  RENOVADO: 'Renovado',
  SALIO_DE_ZONA: 'Salió de la zona permitida',
  VOLVIO_A_ZONA: 'Volvió a la zona permitida',
  DADO_DE_BAJA: 'Dado de baja',
  RESERVADO: 'Reservado',
  TRASLADO_SALIDA: 'Salió a otra sede',
  TRASLADO_LLEGADA: 'Llegó a la sede',
};

function AssetDetail({ id, go, can }: { id: string; go: (r: Route) => void; can: Can }) {
  const d = useLoad(
    () => api<{ asset: Asset; currentLoan: Loan | null; openMaintenance: MaintenanceRecord | null; reservations: Reservation[] }>(`/assets/${id}`),
    [id]
  );
  const h = useLoad(() => api<{ items: AssetEvent[] }>(`/assets/${id}/history`), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retire, setRetire] = useState<{ kind: RetireKind; reason: string }>({ kind: 'perdida', reason: '' });

  async function act(path: string, body: unknown) {
    try {
      await api(path, { body });
      setMsg(null);
      d.reload();
      h.reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  if (d.error) return <Alert>{d.error}</Alert>;
  if (!d.data) return <p className="text-slate-500">Cargando…</p>;
  const { asset, currentLoan, openMaintenance, reservations } = d.data;

  return (
    <>
      <Button variant="ghost" className="no-print mb-2" onClick={() => go({ page: 'activos' })}>
        <ArrowLeft size={16} /> Activos
      </Button>
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col items-center text-center">
          <QrImage text={assetQrText(asset.code)} size={180} />
          <div className="mt-2 text-lg font-bold">{asset.code}</div>
          <div className="text-sm text-slate-600">{asset.name}</div>
          <div className="mt-2">
            <StatusBadge status={asset.status} />
          </div>
          <Button variant="secondary" className="no-print mt-3" onClick={() => window.print()}>
            <Printer size={16} /> Imprimir QR
          </Button>
        </Card>
        <Card className="md:col-span-2 space-y-2 text-sm">
          <dl className="grid grid-cols-2 gap-2">
            <dt className="text-slate-500">Categoría</dt>
            <dd>{asset.categoryName ?? '—'}</dd>
            <dt className="text-slate-500">Marca / modelo</dt>
            <dd>{[asset.brand, asset.model].filter(Boolean).join(' ') || '—'}</dd>
            <dt className="text-slate-500">Serial</dt>
            <dd>{asset.serial ?? '—'}</dd>
            <dt className="text-slate-500">Sede</dt>
            <dd>{asset.siteName ?? '—'}</dd>
            <dt className="text-slate-500">Ubicación</dt>
            <dd>{asset.location ?? '—'}</dd>
            <dt className="text-slate-500">Condición</dt>
            <dd>{CONDITION_LABEL[asset.condition]}</dd>
          </dl>
          {currentLoan && (
            <Alert kind={currentLoan.isOverdue ? 'error' : 'info'}>
              Lo tiene{' '}
              <button className="font-semibold underline" onClick={() => go({ page: 'personas', id: currentLoan.borrowerId })}>
                {currentLoan.borrowerName}
              </button>{' '}
              desde {fmtDate(currentLoan.checkedOutAt)}. {currentLoan.isOverdue ? 'Venció' : 'Vence'} el {fmtDate(currentLoan.dueAt)}.
            </Alert>
          )}
          {openMaintenance && (
            <Alert kind="warn">
              En mantenimiento desde {fmtDate(openMaintenance.openedAt)}: {openMaintenance.reason}
            </Alert>
          )}
          {reservations.length > 0 && (
            <Alert kind="info">
              Reservas: {reservations.map((r) => `${r.borrowerName} (${fmtDate(r.startsAt)} – ${fmtDate(r.endsAt)})`).join(', ')}
            </Alert>
          )}
          {can.operate && (
            <div className="no-print flex flex-wrap gap-2 pt-2">
              {asset.status !== 'baja' && (
                <Button variant="secondary" onClick={() => go({ page: 'reservas', asset: assetOption(asset) })}>
                  <CalendarDays size={16} /> Reservar
                </Button>
              )}
              {can.manage && asset.status !== 'prestado' && asset.status !== 'baja' && (
                <Button variant="danger" onClick={() => setRetiring(!retiring)}>
                  Dar de baja
                </Button>
              )}
            </div>
          )}
          {retiring && asset.status !== 'baja' && (
            <form className="no-print grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), act(`/assets/${id}/retire`, retire))}>
              <Field label="¿Qué pasó?">
                <select className={inputCls} value={retire.kind} onChange={(e) => setRetire({ ...retire, kind: e.target.value as RetireKind })}>
                  {Object.entries(RETIRE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Explicación">
                <input className={inputCls} required minLength={3} value={retire.reason} onChange={(e) => setRetire({ ...retire, reason: e.target.value })} />
              </Field>
              <Button variant="danger" className="sm:col-span-2">Dar de baja para siempre</Button>
            </form>
          )}
          {msg && <Alert>{msg}</Alert>}
        </Card>
      </div>
      <MaintenanceSection asset={asset} open={openMaintenance} operate={can.operate} go={go} onChange={() => (d.reload(), h.reload())} />
      <Card className="mt-4">
        <h2 className="mb-2 font-semibold">Historial</h2>
        <ol className="space-y-2 border-l-2 border-slate-200 pl-4 text-sm">
          {h.data?.items.map((e) => (
            <li key={e.id}>
              <div className="font-medium">
                {EVENT_LABEL[e.type] ?? e.type}
                {e.borrowerName ? ` · ${e.borrowerName}` : ''}
              </div>
              <div className="text-xs text-slate-500">
                {fmtDate(e.at)} {e.actorName ? `· por ${e.actorName}` : ''}
                {typeof e.data?.estado === 'string' ? ` · estado ${CONDITION_LABEL[e.data.estado as 'bueno']}` : ''}
                {typeof e.data?.destino === 'string' ? ` · hacia ${e.data.destino}` : ''}
                {typeof e.data?.sede === 'string' ? ` · ${e.data.sede}` : ''}
                {e.data?.sinConexion ? ' · sin conexión' : ''}
                {typeof e.data?.danos === 'string' ? ` · ${e.data.danos}` : ''}
                {typeof e.data?.motivo === 'string' ? ` · ${e.data.motivo}` : ''}
                {e.loanId && (
                  <button className="no-print ml-2 font-medium text-brand-700 underline" onClick={() => go({ page: 'prestamos', id: e.loanId! })}>
                    Ver acta
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
