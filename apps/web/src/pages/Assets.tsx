import { useState } from 'react';
import { ArrowLeft, Plus, Printer, Wrench } from 'lucide-react';
import { assetQrText, type Asset, type AssetCategory, type AssetEvent, type Loan, type MaintenanceRecord, type Reservation } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { CONDITION_LABEL, fmtDate, STATUS_LABEL } from '../lib/format';
import { Alert, Button, Card, Empty, Field, inputCls, PageHeader, QrImage, StatusBadge, useLoad } from '../ui';

type Can = { manage: boolean; operate: boolean };

export function AssetsPage({ id, go, can }: { id?: string; go: (r: Route) => void; can: Can }) {
  return id ? <AssetDetail id={id} go={go} can={can} /> : <AssetList go={go} can={can} />;
}

function AssetList({ go, can }: { go: (r: Route) => void; can: Can }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [labels, setLabels] = useState(false);
  const list = useLoad(() => api<{ items: Asset[]; total: number }>(`/assets${qs({ search, status, pageSize: 200 })}`), [search, status]);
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
              <Button onClick={() => setCreating(!creating)}>
                <Plus size={16} /> Nuevo
              </Button>
            )}
          </>
        }
      />
      {creating && cats.data && (
        <NewAsset
          categories={cats.data.items}
          onDone={(a) => {
            setCreating(false);
            list.reload();
            go({ page: 'activos', id: a.id });
          }}
        />
      )}
      <div className="mb-3 flex gap-2">
        <input className={inputCls} placeholder="Buscar por nombre, código o serial" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={`${inputCls} max-w-44`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos (sin bajas)</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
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
                    {a.code} · {a.categoryName ?? 'Sin categoría'} {a.location ? `· ${a.location}` : ''}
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

function NewAsset({ categories, onDone }: { categories: AssetCategory[]; onDone: (a: Asset) => void }) {
  const [f, setF] = useState({ name: '', categoryId: categories[0]?.id ?? '', code: '', brand: '', model: '', serial: '', location: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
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
  DADO_DE_BAJA: 'Dado de baja',
  RESERVADO: 'Reservado',
};

function AssetDetail({ id, go, can }: { id: string; go: (r: Route) => void; can: Can }) {
  const d = useLoad(
    () => api<{ asset: Asset; currentLoan: Loan | null; openMaintenance: MaintenanceRecord | null; reservations: Reservation[] }>(`/assets/${id}`),
    [id]
  );
  const h = useLoad(() => api<{ items: AssetEvent[] }>(`/assets/${id}/history`), [id]);
  const [msg, setMsg] = useState<string | null>(null);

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
              {asset.status === 'disponible' && (
                <Button variant="secondary" onClick={() => { const reason = prompt('¿Qué falla tiene?'); if (reason) act(`/assets/${id}/maintenance`, { reason }); }}>
                  <Wrench size={16} /> Enviar a mantenimiento
                </Button>
              )}
              {openMaintenance && (
                <Button variant="secondary" onClick={() => { const resolution = prompt('¿Qué se hizo?'); if (resolution) act(`/maintenance/${openMaintenance.id}/close`, { resolution }); }}>
                  Terminar mantenimiento
                </Button>
              )}
              {can.manage && asset.status !== 'prestado' && asset.status !== 'baja' && (
                <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la baja'); if (reason) act(`/assets/${id}/retire`, { reason }); }}>
                  Dar de baja
                </Button>
              )}
            </div>
          )}
          {msg && <Alert>{msg}</Alert>}
        </Card>
      </div>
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
                {e.data?.sinConexion ? ' · sin conexión' : ''}
                {typeof e.data?.motivo === 'string' ? ` · ${e.data.motivo}` : ''}
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
