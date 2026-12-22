import { useMemo, useState } from 'react';
import { Archive, ArrowDownLeft, ArrowLeft, ArrowUpRight, Boxes, CalendarDays, History, MapPin, MapPinOff, Pencil, Plus, Printer, RefreshCw, Siren, Sparkles, Truck, Upload, Wrench, type LucideIcon } from 'lucide-react';
import { assetQrText, RETIRE_LABEL, type AssetLifecycle, type RetireKind, type WarrantyState, type Asset, type AssetCategory, type AssetEvent, type Loan, type MaintenanceRecord, type Reservation, type Site } from '@kustodia/shared';
import type { Route } from '../App';
import { api, qs } from '../lib/api';
import { CONDITION_LABEL, fmtCop, fmtDate, fmtDateOnly, fmtDay, relative, STATUS_LABEL } from '../lib/format';
import { custodySummary, duration, type CustodySpan } from '../lib/custody';
import { routePath, type WarrantyFilter } from '../lib/router';
import { ImportPanel } from './Import';
import { MaintenanceSection } from './Maintenance';
import { AssetIncidents } from './Incidents';
import { assetOption } from './Pickers';
import { useSites } from './Sites';
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, inputCls, PageHeader, QrImage, Skeleton, SkeletonRows, StatusBadge, Tabs, tabPanelProps, toast, useLoad, LockedButton, Gate, type Tone } from '../ui';
import { usePlan } from '../lib/plan';

type Can = { manage: boolean; operate: boolean };

export function AssetsPage({ id, warranty, go, can }: { id?: string; warranty?: WarrantyFilter; go: (r: Route) => void; can: Can }) {
  return id ? <AssetDetail id={id} go={go} can={can} /> : <AssetList key={warranty ?? ''} initialWarranty={warranty ?? ''} go={go} can={can} />;
}

const WARRANTY_LABEL: Record<WarrantyFilter, string> = { por_vencer: 'Garantía por vencer', vencida: 'Garantía vencida' };

function AssetList({ go, can, initialWarranty }: { go: (r: Route) => void; can: Can; initialWarranty: WarrantyFilter | '' }) {
  const [warranty, setWarranty] = useState<WarrantyFilter | ''>(initialWarranty);
  const withImport = usePlan().has('importacion');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [labels, setLabels] = useState(false);
  const [siteId, setSiteId] = useState('');
  const sites = useSites();
  const manySites = (sites.data?.items.length ?? 0) > 1;
  const list = useLoad(() => api<{ items: Asset[]; total: number }>(`/assets${qs({ search, status, siteId, warranty, pageSize: 200 })}`), [search, status, siteId, warranty]);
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
            {can.manage && (
              <Button onClick={() => setCreating(!creating)}>
                <Plus size={16} /> Nuevo
              </Button>
            )}
          </>
        }
      />
      {importing && withImport && <ImportPanel kind="activos" onClose={() => setImporting(false)} onDone={() => (list.reload(), cats.reload())} />}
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
        <input className={inputCls} type="search" aria-label="Buscar activos" placeholder="Buscar por nombre, código o serial" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={`${inputCls} max-w-44`} aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos (sin bajas)</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className={`${inputCls} max-w-48`} aria-label="Garantía" value={warranty} onChange={(e) => setWarranty(e.target.value as WarrantyFilter | '')}>
          <option value="">Cualquier garantía</option>
          {Object.entries(WARRANTY_LABEL).map(([k, v]) => (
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
        <DataTable
          caption="Activos"
          rows={list.data?.items}
          rowKey={(a) => a.id}
          onRowClick={(a) => go({ page: 'activos', id: a.id })}
          rowLabel={(a) => `Abrir ${a.name} (${a.code})`}
          initialSort={{ key: 'nombre', dir: 'asc' }}
          empty={
            <EmptyState
              icon={Boxes}
              title={search || status || siteId || warranty ? 'Ningún activo coincide' : 'Aún no hay activos'}
              action={can.manage && !search && !status && !siteId && !warranty ? <Button onClick={() => setCreating(true)}><Plus size={16} /> Registrar el primero</Button> : undefined}
            >
              {search || status || siteId || warranty ? 'Prueba con otra búsqueda o quita los filtros.' : 'Crea el primero e imprime su QR para pegarlo.'}
            </EmptyState>
          }
          columns={[
            {
              key: 'nombre',
              header: 'Activo',
              sort: (a) => a.name,
              cell: (a) => (
                <>
                  <span className="font-medium">{a.name}</span>
                  <span className="block text-xs text-ink-subtle">{a.code}</span>
                </>
              ),
            },
            { key: 'categoria', header: 'Categoría', sort: (a) => a.categoryName ?? '', cell: (a) => a.categoryName ?? 'Sin categoría', hideOnMobile: true },
            ...(manySites ? [{ key: 'sede', header: 'Sede', sort: (a: Asset) => a.siteName ?? '', cell: (a: Asset) => a.siteName ?? '—', hideOnMobile: true }] : []),
            { key: 'ubicacion', header: 'Ubicación', cell: (a) => a.location ?? '—', hideOnMobile: true },
            { key: 'estado', header: 'Estado', sort: (a) => STATUS_LABEL[a.status], cell: (a) => <StatusBadge status={a.status} /> },
          ]}
        />
      </Card>
      {list.data && list.data.total > list.data.items.length && (
        <p className="mt-2 text-xs text-ink-subtle">
          Se muestran {list.data.items.length} de {list.data.total.toLocaleString('es-CO')}. Usa la búsqueda para encontrar el resto.
        </p>
      )}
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
            <div className="text-[9px] text-slate-500">Kustodia</div>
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
  INCIDENCIA_ABIERTA: 'Se abrió una incidencia',
  INCIDENCIA_CERRADA: 'Se cerró una incidencia',
};

const EVENT_STYLE: Record<string, { icon: LucideIcon; cls: string }> = {
  CREADO: { icon: Sparkles, cls: 'bg-brand-50 text-brand-700' },
  ACTUALIZADO: { icon: Pencil, cls: 'bg-slate-100 text-ink-muted' },
  PRESTADO: { icon: ArrowUpRight, cls: 'bg-info-50 text-info-700' },
  DEVUELTO: { icon: ArrowDownLeft, cls: 'bg-success-50 text-success-700' },
  RENOVADO: { icon: RefreshCw, cls: 'bg-info-50 text-info-700' },
  MANTENIMIENTO_INICIO: { icon: Wrench, cls: 'bg-warning-50 text-warning-700' },
  MANTENIMIENTO_FIN: { icon: Wrench, cls: 'bg-success-50 text-success-700' },
  SALIO_DE_ZONA: { icon: MapPinOff, cls: 'bg-danger-50 text-danger-700' },
  VOLVIO_A_ZONA: { icon: MapPin, cls: 'bg-success-50 text-success-700' },
  DADO_DE_BAJA: { icon: Archive, cls: 'bg-slate-100 text-ink-muted' },
  RESERVADO: { icon: CalendarDays, cls: 'bg-violet-50 text-violet-800' },
  TRASLADO_SALIDA: { icon: Truck, cls: 'bg-violet-50 text-violet-800' },
  TRASLADO_LLEGADA: { icon: Truck, cls: 'bg-success-50 text-success-700' },
  INCIDENCIA_ABIERTA: { icon: Siren, cls: 'bg-danger-50 text-danger-700' },
  INCIDENCIA_CERRADA: { icon: Siren, cls: 'bg-success-50 text-success-700' },
};

type DetailTab = 'resumen' | 'historial' | 'mantenimiento' | 'incidencias';

/** Ficha 360° del activo: quién lo tiene, sus datos, su cadena de custodia y su mantenimiento. */
function AssetDetail({ id, go, can }: { id: string; go: (r: Route) => void; can: Can }) {
  const d = useLoad(
    () => api<{ asset: Asset; lifecycle: AssetLifecycle; currentLoan: Loan | null; openMaintenance: MaintenanceRecord | null; reservations: Reservation[] }>(`/assets/${id}`),
    [id]
  );
  const h = useLoad(() => api<{ items: AssetEvent[] }>(`/assets/${id}/history`), [id]);
  const [tab, setTab] = useState<DetailTab>('resumen');
  const [msg, setMsg] = useState<string | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retire, setRetire] = useState<{ kind: RetireKind; reason: string }>({ kind: 'perdida', reason: '' });
  const custody = useMemo(() => (h.data ? custodySummary(h.data.items) : null), [h.data]);

  async function act(path: string, body: unknown) {
    try {
      await api(path, { body });
      setMsg(null);
      setRetiring(false);
      d.reload();
      h.reload();
      toast('Activo dado de baja.');
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  if (d.error) return <Alert>{d.error}</Alert>;
  if (!d.data)
    return (
      <Card className="p-0">
        <SkeletonRows rows={4} label="Cargando activo…" />
      </Card>
    );
  const { asset, currentLoan, openMaintenance, reservations } = d.data;

  return (
    <>
      <Button variant="ghost" className="no-print mb-2 -ml-2" onClick={() => go({ page: 'activos' })}>
        <ArrowLeft size={16} /> Activos
      </Button>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight md:text-2xl">{asset.name}</h1>
            <StatusBadge status={asset.status} />
          </div>
          <p className="text-sm text-ink-muted">
            {asset.code} · {asset.categoryName ?? 'Sin categoría'}
            {asset.siteName ? ` · ${asset.siteName}` : ''}
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          {can.operate && asset.status !== 'baja' && (
            <Button variant="secondary" onClick={() => go({ page: 'reservas', asset: assetOption(asset) })}>
              <CalendarDays size={16} /> Reservar
            </Button>
          )}
          <Button variant="secondary" onClick={() => (setTab('resumen'), setTimeout(() => window.print(), 50))}>
            <Printer size={16} /> Imprimir QR
          </Button>
          {can.manage && asset.status !== 'prestado' && asset.status !== 'baja' && (
            <Button variant="danger" onClick={() => setRetiring(!retiring)} aria-expanded={retiring}>
              Dar de baja
            </Button>
          )}
        </div>
      </div>

      {retiring && asset.status !== 'baja' && (
        <Card className="no-print mb-4">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), act(`/assets/${id}/retire`, retire))}>
            <Field label="¿Qué pasó?">
              <select className={inputCls} value={retire.kind} onChange={(e) => setRetire({ ...retire, kind: e.target.value as RetireKind })}>
                {Object.entries(RETIRE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Explicación">
              <input className={inputCls} required minLength={3} value={retire.reason} onChange={(e) => setRetire({ ...retire, reason: e.target.value })} />
            </Field>
            <div className="flex gap-2 sm:col-span-2">
              <Button variant="danger">Dar de baja para siempre</Button>
              <Button type="button" variant="ghost" onClick={() => setRetiring(false)}>Cancelar</Button>
            </div>
          </form>
        </Card>
      )}
      {msg && <div className="mb-4"><Alert>{msg}</Alert></div>}

      {/* Custodia actual y cifras de su vida útil */}
      <div className="mb-4 grid gap-3 md:grid-cols-4">
        <Card className="md:col-span-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Custodia actual</div>
          {currentLoan ? (
            <div className="mt-1">
              <a
                href={routePath({ page: 'personas', id: currentLoan.borrowerId })}
                onClick={(e) => (e.preventDefault(), go({ page: 'personas', id: currentLoan.borrowerId }))}
                className="text-lg font-semibold text-brand-800 hover:underline"
              >
                {currentLoan.borrowerName}
              </a>
              <p className={`text-sm ${currentLoan.isOverdue ? 'font-semibold text-danger-700' : 'text-ink-muted'}`}>
                Lo tiene desde hace {duration(currentLoan.checkedOutAt, null)} · {currentLoan.isOverdue ? 'venció' : 'vence'} {relative(currentLoan.dueAt)}
              </p>
            </div>
          ) : openMaintenance ? (
            <div className="mt-1">
              <div className="text-lg font-semibold">En mantenimiento</div>
              <p className="text-sm text-ink-muted">Desde hace {duration(openMaintenance.openedAt, null)}: {openMaintenance.reason}</p>
            </div>
          ) : (
            <div className="mt-1">
              <div className="text-lg font-semibold">{asset.status === 'baja' ? 'Dado de baja' : asset.status === 'traslado' ? 'En camino a otra sede' : 'En la organización'}</div>
              <p className="text-sm text-ink-muted">{[asset.siteName, asset.location].filter(Boolean).join(' · ') || 'Sin ubicación registrada'}</p>
            </div>
          )}
        </Card>
        <Stat label="Préstamos" value={custody ? custody.loans.toLocaleString('es-CO') : null} />
        <Stat label="Días prestado" value={custody ? custody.daysOnLoan.toLocaleString('es-CO') : null} hint={custody?.firstAt ? `desde ${fmtDay(custody.firstAt)}` : undefined} />
      </div>

      <Tabs
        label="Secciones del activo"
        idBase="activo"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'resumen', label: 'Resumen' },
          { key: 'historial', label: 'Línea de tiempo', count: h.data?.items.length },
          { key: 'mantenimiento', label: 'Mantenimiento', count: custody?.maintenanceCount },
          { key: 'incidencias', label: 'Incidencias', count: custody?.incidentCount },
        ]}
      />
      <div {...tabPanelProps('activo', tab)} className="outline-none">
        {tab === 'resumen' && (
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="flex flex-col items-center text-center">
              <QrImage text={assetQrText(asset.code)} size={180} />
              <div className="mt-2 text-lg font-bold">{asset.code}</div>
              <div className="text-sm text-ink-muted">{asset.name}</div>
            </Card>
            <Card className="space-y-3 text-sm md:col-span-2">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <dt className="text-ink-subtle">Categoría</dt>
                <dd>{asset.categoryName ?? '—'}</dd>
                <dt className="text-ink-subtle">Marca / modelo</dt>
                <dd>{[asset.brand, asset.model].filter(Boolean).join(' ') || '—'}</dd>
                <dt className="text-ink-subtle">Serial</dt>
                <dd>{asset.serial ?? '—'}</dd>
                <dt className="text-ink-subtle">Sede</dt>
                <dd>{asset.siteName ?? '—'}</dd>
                <dt className="text-ink-subtle">Ubicación</dt>
                <dd>{asset.location ?? '—'}</dd>
                <dt className="text-ink-subtle">Condición</dt>
                <dd>{CONDITION_LABEL[asset.condition]}</dd>
                <dt className="text-ink-subtle">Registrado</dt>
                <dd>{fmtDay(asset.createdAt)}</dd>
              </dl>
              {reservations.length > 0 && (
                <div>
                  <h3 className="mb-1 font-semibold">Próximas reservas</h3>
                  <ul className="divide-y divide-line">
                    {reservations.map((r) => (
                      <li key={r.id} className="py-1.5">
                        {r.borrowerName} <span className="text-ink-subtle">· {fmtDate(r.startsAt)} – {fmtDate(r.endsAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </div>
        )}
        {tab === 'resumen' && (
          <div className="mt-4">
            <LifecycleCard asset={asset} lifecycle={d.data.lifecycle} manage={can.manage} onSaved={() => (d.reload(), h.reload())} />
          </div>
        )}
        {tab === 'historial' && <Timeline events={h.data?.items} spans={custody?.spans ?? []} go={go} />}
        {tab === 'mantenimiento' && (
          <Gate feature="mantenimiento" manage={can.manage}>
            <MaintenanceSection asset={asset} open={openMaintenance} operate={can.operate} go={go} onChange={() => (d.reload(), h.reload())} />
          </Gate>
        )}
        {tab === 'incidencias' && (
          <Gate feature="incidencias" manage={can.manage}>
            <AssetIncidents asset={asset} go={go} can={can} onChange={() => (d.reload(), h.reload())} />
          </Gate>
        )}
      </div>
    </>
  );
}

const WARRANTY_BADGE: Record<WarrantyState, { label: string; tone: Tone }> = {
  vigente: { label: 'Vigente', tone: 'success' },
  por_vencer: { label: 'Por vencer', tone: 'warning' },
  vencida: { label: 'Vencida', tone: 'neutral' },
};

/** Valor y garantía: compra, valor en libros (depreciación lineal), costo de mantenimiento y garantía. */
function LifecycleCard({ asset, lifecycle: l, manage, onSaved }: { asset: Asset; lifecycle: AssetLifecycle; manage: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const empty = asset.value == null && !asset.purchasedOn && !asset.warrantyUntil && !asset.usefulLifeMonths;
  return (
    <Card className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Valor y garantía</h2>
        {manage && !editing && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            <Pencil size={16} /> {empty ? 'Registrar' : 'Editar'}
          </Button>
        )}
      </div>
      {editing ? (
        <LifecycleForm asset={asset} onCancel={() => setEditing(false)} onSaved={() => (setEditing(false), onSaved())} />
      ) : empty ? (
        <p className="text-ink-muted">Registra la compra, la vida útil y la garantía para ver cuánto vale hoy y cuándo vence.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            <div>
              <dt className="text-ink-subtle">Valor de compra</dt>
              <dd className="text-base font-semibold">{asset.value != null ? fmtCop(asset.value) : '—'}</dd>
              {asset.purchasedOn && <dd className="text-xs text-ink-subtle">el {fmtDateOnly(asset.purchasedOn)}</dd>}
            </div>
            <div>
              <dt className="text-ink-subtle">Valor en libros hoy</dt>
              <dd className="text-base font-semibold">{l.bookValue != null ? fmtCop(l.bookValue) : '—'}</dd>
              {l.bookValue == null && <dd className="text-xs text-ink-subtle">Falta fecha, valor o vida útil</dd>}
            </div>
            <div>
              <dt className="text-ink-subtle">Mantenimiento</dt>
              <dd className="text-base font-semibold">{fmtCop(l.maintenanceCost)}</dd>
              {l.totalCost != null && <dd className="text-xs text-ink-subtle">Costo total {fmtCop(l.totalCost)}</dd>}
            </div>
            <div>
              <dt className="text-ink-subtle">Garantía</dt>
              <dd>
                {l.warranty ? <Badge tone={WARRANTY_BADGE[l.warranty].tone}>{WARRANTY_BADGE[l.warranty].label}</Badge> : '—'}
              </dd>
              {asset.warrantyUntil && <dd className="text-xs text-ink-subtle">hasta el {fmtDateOnly(asset.warrantyUntil)}</dd>}
            </div>
          </dl>
          {l.lifeUsed != null && (
            <div>
              <div className="flex justify-between text-xs text-ink-muted">
                <span>Vida útil: {asset.usefulLifeMonths} meses</span>
                <span>{l.lifeUsed >= 1 ? 'Cumplida' : `Termina el ${fmtDateOnly(l.lifeEndsOn!)}`}</span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-slate-100" role="progressbar" aria-label="Vida útil consumida" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.lifeUsed * 100)}>
                <div className={`h-2 rounded-full ${l.lifeUsed >= 1 ? 'bg-warning-600' : 'bg-brand-600'}`} style={{ width: `${Math.round(l.lifeUsed * 100)}%` }} />
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function LifecycleForm({ asset, onCancel, onSaved }: { asset: Asset; onCancel: () => void; onSaved: () => void }) {
  const str = (v: number | string | null | undefined) => (v == null ? '' : String(v));
  const [f, setF] = useState({
    value: str(asset.value),
    purchasedOn: str(asset.purchasedOn),
    usefulLifeMonths: str(asset.usefulLifeMonths),
    residualValue: str(asset.residualValue),
    warrantyUntil: str(asset.warrantyUntil),
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const numOrNull = (v: string) => (v === '' ? null : Number(v));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/assets/${asset.id}`, {
        method: 'PATCH',
        body: {
          value: numOrNull(f.value),
          purchasedOn: f.purchasedOn || null,
          usefulLifeMonths: numOrNull(f.usefulLifeMonths),
          residualValue: numOrNull(f.residualValue),
          warrantyUntil: f.warrantyUntil || null,
        },
      });
      toast('Valor y garantía guardados.');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Field label="Valor de compra">
        <input className={inputCls} type="number" min={0} step="any" value={f.value} onChange={set('value')} />
      </Field>
      <Field label="Fecha de compra">
        <input className={inputCls} type="date" value={f.purchasedOn} onChange={set('purchasedOn')} />
      </Field>
      <Field label="Vida útil (meses)" hint="Ej.: 36 para un portátil">
        <input className={inputCls} type="number" min={1} max={1200} value={f.usefulLifeMonths} onChange={set('usefulLifeMonths')} />
      </Field>
      <Field label="Valor residual" hint="Lo que valdrá al final">
        <input className={inputCls} type="number" min={0} step="any" value={f.residualValue} onChange={set('residualValue')} />
      </Field>
      <Field label="Garantía hasta">
        <input className={inputCls} type="date" value={f.warrantyUntil} onChange={set('warrantyUntil')} />
      </Field>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
        <Button>Guardar</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
      {error && (
        <div className="sm:col-span-2 lg:col-span-5">
          <Alert>{error}</Alert>
        </div>
      )}
    </form>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  return (
    <Card>
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{label}</div>
      {value === null ? <Skeleton className="mt-2 h-7 w-12" /> : <div className="mt-1 text-2xl font-bold">{value}</div>}
      {hint && <div className="text-xs text-ink-subtle">{hint}</div>}
    </Card>
  );
}

/** Línea de tiempo: cada evento con quién, cuándo y por cuánto tiempo lo tuvo cada persona. */
function Timeline({ events, spans, go }: { events: AssetEvent[] | undefined; spans: CustodySpan[]; go: (r: Route) => void }) {
  if (!events) return <Card className="p-0"><SkeletonRows rows={4} label="Cargando historial…" /></Card>;
  if (!events.length) return <Card><EmptyState icon={History} title="Sin movimientos todavía" /></Card>;
  const spanOf = new Map(spans.filter((s) => s.loanId).map((s) => [s.loanId!, s]));
  return (
    <Card>
      <ol className="relative space-y-5 before:absolute before:bottom-2 before:left-[1.125rem] before:top-2 before:w-px before:bg-line">
        {events.map((e) => {
          const style = EVENT_STYLE[e.type] ?? EVENT_STYLE.ACTUALIZADO;
          const span = e.type === 'DEVUELTO' && e.loanId ? spanOf.get(e.loanId) : undefined;
          const extra = [
            typeof e.data?.estado === 'string' ? `estado ${CONDITION_LABEL[e.data.estado as 'bueno'] ?? e.data.estado}` : null,
            typeof e.data?.destino === 'string' ? `hacia ${e.data.destino}` : null,
            typeof e.data?.sede === 'string' ? e.data.sede : null,
            typeof e.data?.danos === 'string' ? e.data.danos : null,
            typeof e.data?.motivo === 'string' ? e.data.motivo : null,
            e.data?.sinConexion ? 'registrado sin conexión' : null,
          ].filter(Boolean);
          return (
            <li key={e.id} className="relative flex gap-3">
              <span className={`relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full ring-4 ring-surface ${style.cls}`}>
                <style.icon size={16} aria-hidden />
              </span>
              <div className="min-w-0 flex-1 pt-1 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold">
                    {EVENT_LABEL[e.type] ?? e.type}
                    {e.borrowerName ? <span className="font-normal"> · {e.borrowerName}</span> : null}
                  </span>
                  <time dateTime={e.at} className="text-xs text-ink-subtle">{fmtDate(e.at)}</time>
                </div>
                <div className="text-xs text-ink-muted">
                  {e.actorName ? `Por ${e.actorName}` : ''}
                  {span ? `${e.actorName ? ' · ' : ''}lo tuvo ${duration(span.from, span.to)}` : ''}
                  {extra.length ? `${e.actorName || span ? ' · ' : ''}${extra.join(' · ')}` : ''}
                </div>
                {e.loanId && (
                  <a
                    href={routePath({ page: 'prestamos', id: e.loanId })}
                    onClick={(ev) => (ev.preventDefault(), go({ page: 'prestamos', id: e.loanId! }))}
                    className="no-print mt-0.5 inline-block text-xs font-semibold text-brand-700 hover:underline"
                  >
                    Ver acta
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
