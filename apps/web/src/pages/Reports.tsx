import { useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { bestWorst, REPORT_LABEL, REPORT_TYPES, RETIRE_LABEL, type AuditEntry, type KpiUnit, type Metrics, type ReportType, type SiteComparison, type SiteKpiRow } from '@kustodia/shared';
import type { Route } from '../App';
import { api, apiBlob, qs } from '../lib/api';
import { saveBlob } from '../lib/download';
import { fmtCop, fmtDate, fmtDay } from '../lib/format';
import { Alert, Button, Card, Empty, Gate, inputCls, LockedButton, PageHeader, useLoad } from '../ui';
import { usePlan } from '../lib/plan';
import { InsightsPanel } from './Insights';
import { useSites } from './Sites';

type Go = (r: Route) => void;
const PERIODS = [[30, 'Últimos 30 días'], [90, 'Últimos 90 días'], [180, 'Últimos 6 meses'], [365, 'Último año']] as const;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—');
const hours = (h: number | null) => (h === null ? '—' : h < 1 ? '< 1 h' : h >= 48 ? `${(h / 24).toFixed(1).replace('.', ',')} días` : `${Math.round(h)} h`);

export function ReportsPage({ go, can }: { go: Go; can: { manage: boolean; operate: boolean } }) {
  const [days, setDays] = useState(90);
  const [siteId, setSiteId] = useState('');
  const [tab, setTab] = useState<'metricas' | 'sedes' | 'predicciones' | 'auditoria'>('metricas');
  const sites = useSites();
  const manySites = (sites.data?.items.length ?? 0) > 1;
  const m = useLoad(() => api<Metrics>(`/metrics${qs({ days, siteId })}`), [days, siteId]);
  const tabs = ([['metricas', 'Métricas'], ['sedes', 'Entre sedes'], ['predicciones', 'Predicciones'], ['auditoria', 'Quién hizo qué']] as const).filter(
    ([k]) => (k !== 'auditoria' || can.manage) && (k !== 'sedes' || manySites) && (k === 'metricas' || k === 'sedes' || can.operate)
  );
  const period = (
    <select aria-label="Periodo" className={`${inputCls} max-w-48`} value={days} onChange={(e) => setDays(Number(e.target.value))}>
      {PERIODS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
    </select>
  );
  return (
    <>
      <PageHeader title="Informes" />
      {tabs.length > 1 && (
        <div className="mb-3 flex max-w-2xl gap-1 rounded-lg bg-slate-200 p-1 text-sm font-semibold">
          {tabs.map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`flex-1 rounded-md py-1.5 ${tab === k ? 'bg-white shadow' : 'text-slate-600'}`}>{label}</button>
          ))}
        </div>
      )}
      {tab === 'sedes' ? (
        <Gate feature="multisede" manage={can.manage}>
          <div className="mb-3">{period}</div>
          <SitesCompare days={days} />
        </Gate>
      ) : tab === 'auditoria' ? (
        <Audit />
      ) : tab === 'predicciones' ? (
        <Gate feature="inteligencia" manage={can.manage}>
          <InsightsPanel go={go} />
        </Gate>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            {period}
            {manySites && (
              <select aria-label="Sede" className={`${inputCls} max-w-48`} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">Todas las sedes</option>
                {sites.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
          </div>
          {m.error && <Alert>{m.error}</Alert>}
          {m.data && <Charts m={m.data} go={go} />}
          <Downloads days={days} siteId={siteId} manage={can.manage} />
        </>
      )}
    </>
  );
}

function Charts({ m, go }: { m: Metrics; go: Go }) {
  const t = m.totals;
  const tiles = [
    ['Préstamos', String(t.loans), ''],
    ['Con retraso', pct(t.late, t.loans), `${t.late} de ${t.loans}`],
    ['Duración promedio', hours(t.avgHours), 'de lo ya devuelto'],
    ['Pérdidas', String(t.losses), t.lossValue ? fmtCop(t.lossValue) : 'pérdida, robo o daño total'],
    ['Mantenimiento', fmtCop(t.maintenanceCost), 'arreglos terminados'],
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map(([label, value, note]) => (
          <Card key={label}>
            <div className="text-xs text-slate-500">{label}</div>
            <div className="mt-1 text-xl font-bold">{value}</div>
            <div className="text-xs text-slate-500">{note}</div>
          </Card>
        ))}
      </div>
      <Periods m={m} />
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Bars title="Activos más usados" unit="préstamos" rows={m.topAssets.map((a) => ({ key: a.id, name: a.name, note: a.code, value: a.loans, tip: `${a.loans} préstamos · ${hours(a.hours)} en uso`, onClick: () => go({ page: 'activos', id: a.id }) }))} />
        <Bars title="Préstamos por sede" unit="préstamos" rows={m.sites.map((s) => ({ key: s.id, name: s.name, note: `${s.assets} activos${s.loans ? ` · ${pct(s.late, s.loans)} con retraso` : ''}`, value: s.loans, tip: `${s.loans} préstamos, ${s.late} con retraso` }))} />
        <Bars title="Préstamos por categoría" unit="préstamos" rows={m.categories.map((c) => ({ key: c.name, name: c.name, note: `${pct(c.late, c.loans)} con retraso`, value: c.loans, tip: `${c.loans} préstamos, ${c.late} con retraso` }))} />
        <Card>
          <h2 className="mb-2 font-semibold">Pérdidas</h2>
          {m.losses.length === 0 ? <Empty>Sin pérdidas en el periodo.</Empty> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {m.losses.map((l) => (
                <li key={l.id} className="flex justify-between gap-2 py-1.5">
                  <button className="text-left" onClick={() => go({ page: 'activos', id: l.id })}>
                    <span className="font-medium">{l.name}</span> <span className="text-xs text-slate-500">{l.code}</span>
                    <span className="block text-xs text-slate-500">{RETIRE_LABEL[l.kind]} · {fmtDay(l.at)}</span>
                  </button>
                  <span>{l.value === null ? 'Sin valor' : fmtCop(l.value)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

const dayFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('es-CO', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Columnas por día, semana o mes. El total y los retrasos salen al pasar por encima o enfocar. */
function Periods({ m }: { m: Metrics }) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(1, ...m.periods.map((p) => p.loans));
  const name = (s: string) => (m.bucket === 'month' ? monthFmt : dayFmt).format(new Date(`${s}T00:00:00Z`));
  const label = (s: string) => (m.bucket === 'week' ? `Semana del ${name(s)}` : name(s));
  const cur = on === null ? null : m.periods[on];
  const step = Math.ceil(m.periods.length / 6);
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Préstamos por {{ day: 'día', week: 'semana', month: 'mes' }[m.bucket]}</h2>
        <p className="text-xs text-slate-500" aria-live="polite">
          {cur ? `${label(cur.start)}: ${cur.loans} préstamos, ${cur.late} con retraso` : `Máximo: ${max}`}
        </p>
      </div>
      <div className="mt-3 flex h-36 items-end gap-0.5 border-b border-slate-300" onMouseLeave={() => setOn(null)}>
        {m.periods.map((p, i) => (
          <button
            key={p.start} type="button" className="flex h-full min-w-0 flex-1 items-end justify-center focus:outline-none"
            aria-label={`${label(p.start)}: ${p.loans} préstamos, ${p.late} con retraso`}
            onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} onClick={() => setOn(i)}
          >
            <span className={`w-full max-w-6 rounded-t ${on === i ? 'bg-brand-800' : 'bg-brand-600'}`} style={{ height: p.loans ? `max(3px, ${(p.loans / max) * 100}%)` : 0 }} />
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-0.5 text-[11px] text-slate-500" aria-hidden>
        {m.periods.map((p, i) => <span key={p.start} className="min-w-0 flex-1 whitespace-nowrap">{i % step === 0 ? name(p.start) : ''}</span>)}
      </div>
    </Card>
  );
}

interface Bar { key: string; name: string; note: string; value: number; tip: string; onClick?: () => void }
function Bars({ title, unit, rows }: { title: string; unit: string; rows: Bar[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{title}</h2>
      {rows.every((r) => !r.value) ? <Empty>Sin {unit} en el periodo.</Empty> : (
        <ul className="space-y-2.5 text-sm">
          {rows.map((r) => (
            <li key={r.key} title={r.tip}>
              <div className="flex justify-between gap-2">
                {r.onClick ? <button className="truncate text-left hover:underline" onClick={r.onClick}>{r.name}</button> : <span className="truncate">{r.name}</span>}
                <span className="font-semibold">{r.value}</span>
              </div>
              <div className="my-0.5 h-2"><div className="h-2 rounded-r bg-brand-600" style={{ width: `${(r.value / max) * 100}%` }} /></div>
              <div className="text-xs text-slate-500">{r.note}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const REPORT_HINT: Record<ReportType, string> = {
  inventario: 'Todos los activos, dónde están y quién los tiene',
  prestamos: 'Los del periodo elegido',
  vencidos: 'Lo que debía volver y no ha vuelto',
  mantenimiento: 'Arreglos y costos del periodo',
  sedes: 'Los indicadores de cada sede, lado a lado, con su definición',
  auditoria: 'Quién hizo qué en el periodo',
};

function Downloads({ days, siteId, manage }: { days: number; siteId: string; manage: boolean }) {
  const { has } = usePlan();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function get(type: ReportType, format: 'xlsx' | 'pdf') {
    setBusy(`${type}.${format}`);
    try {
      saveBlob(await apiBlob(`/reports/${type}${qs({ format, days, siteId })}`), `kustodia-${type}.${format}`);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Card className="mt-4">
      <h2 className="mb-1 font-semibold">Descargar informes</h2>
      <ul className="divide-y divide-slate-100 text-sm">
        {REPORT_TYPES.filter((r) => (manage || r !== 'auditoria') && (r !== 'sedes' || has('multisede'))).map((r) => (
          <li key={r} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <div className="font-medium">{REPORT_LABEL[r]}</div>
              <div className="text-xs text-slate-500">{REPORT_HINT[r]}</div>
            </div>
            {r === 'auditoria' && !has('auditoria_exportacion') ? (
              <LockedButton feature="auditoria_exportacion" manage={manage}>Descargar</LockedButton>
            ) : (
            <div className="flex gap-2">
              <Button variant="secondary" disabled={busy !== null} onClick={() => get(r, 'xlsx')}><FileSpreadsheet size={16} /> Excel</Button>
              <Button variant="secondary" disabled={busy !== null} onClick={() => get(r, 'pdf')}><FileText size={16} /> PDF</Button>
            </div>
            )}
          </li>
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const a = useLoad(() => api<{ items: AuditEntry[]; total: number }>(`/audit${qs({ page, pageSize: 50 })}`), [page]);
  if (a.error) return <Alert>{a.error}</Alert>;
  if (!a.data) return <p className="text-slate-500">Cargando…</p>;
  return (
    <Card>
      <p className="mb-2 text-xs text-slate-500">Cada cambio queda registrado y nadie puede editarlo ni borrarlo.</p>
      {a.data.total === 0 && <Empty>Aún no hay cambios registrados.</Empty>}
      <ul className="divide-y divide-slate-100 text-sm">
        {a.data.items.map((e) => (
          <li key={e.id} className="py-2">
            <div><b>{e.actorName}</b>{e.actorKind === 'plataforma' ? ' (soporte de Kustodia)' : { api: ' (API)', portal: ' (portal)', kiosco: ' (kiosco)', usuario: '' }[e.actorKind]} · {e.label}</div>
            <div className="text-xs break-words text-slate-500">
              {fmtDate(e.at)}{e.ip ? ` · ${e.ip}` : ''}
              {Object.keys(e.data).length > 0 && ` · ${Object.entries(e.data).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')}`}
            </div>
          </li>
        ))}
      </ul>
      {a.data.total > 50 && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Más recientes</Button>
          <span className="text-slate-500">Página {page} de {Math.ceil(a.data.total / 50)}</span>
          <Button variant="secondary" disabled={page * 50 >= a.data.total} onClick={() => setPage(page + 1)}>Anteriores</Button>
        </div>
      )}
    </Card>
  );
}

const fmtKpi = (unit: KpiUnit, v: number | null) =>
  v === null ? '—' : unit === 'percent' ? `${Math.round(v * 100)} %` : unit === 'money' ? fmtCop(v) : unit === 'hours' ? hours(v) : String(v);

/** Cada sede con los mismos indicadores, lado a lado. Marca la mejor y la peor donde comparar tiene sentido. */
function SitesCompare({ days }: { days: number }) {
  const c = useLoad(() => api<SiteComparison>(`/metrics/sites${qs({ days })}`), [days]);
  if (c.error) return <Alert>{c.error}</Alert>;
  if (!c.data) return <p className="text-slate-500">Cargando…</p>;
  const { sites, total, definitions } = c.data;
  const marks = Object.fromEntries(definitions.map((d) => [d.key, bestWorst(sites, d.key)]));
  const cell = (r: SiteKpiRow, key: (typeof definitions)[number]['key'], unit: KpiUnit, isTotal = false) => {
    const m = marks[key];
    const id = r.siteId ?? '';
    const best = !isTotal && m.best.includes(id);
    const worst = !isTotal && m.worst.includes(id);
    return (
      <td key={key} className={`px-3 py-2 text-right whitespace-nowrap ${best ? 'bg-emerald-50 font-semibold text-emerald-800' : worst ? 'bg-rose-50 font-semibold text-rose-800' : ''}`}>
        {fmtKpi(unit, r.values[key])}
        {best && <span className="sr-only"> (la mejor)</span>}
        {worst && <span className="sr-only"> (la más baja)</span>}
      </td>
    );
  };
  return (
    <>
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto focus:outline-2 focus:outline-brand-600" tabIndex={0} role="region" aria-label="Tabla de indicadores por sede (se desplaza de lado)">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Indicadores por sede, últimos {days} días</caption>
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th scope="col" className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Sede</th>
                {definitions.map((d) => <th key={d.key} scope="col" className="px-3 py-2 text-right font-semibold" title={d.definition}>{d.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sites.map((r) => (
                <tr key={r.siteId ?? 'sin-sede'}>
                  <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left font-medium whitespace-nowrap">{r.name}</th>
                  {definitions.map((d) => cell(r, d.key, d.unit))}
                </tr>
              ))}
              <tr className="bg-slate-50">
                <th scope="row" className="sticky left-0 bg-slate-50 px-3 py-2 text-left font-semibold whitespace-nowrap">{total.name}</th>
                {definitions.map((d) => cell(total, d.key, d.unit, true))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <p className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600">
        <span><span className="mr-1 inline-block h-3 w-3 rounded-sm bg-emerald-100 align-middle" aria-hidden />La mejor sede en ese indicador</span>
        <span><span className="mr-1 inline-block h-3 w-3 rounded-sm bg-rose-100 align-middle" aria-hidden />La más baja</span>
        <span>«—» = sin datos para calcularlo</span>
      </p>
      <Card className="mt-4">
        <h2 className="mb-2 font-semibold">Cómo se calcula cada indicador</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
          {definitions.map((d) => (
            <div key={d.key}>
              <dt className="font-medium">{d.label}</dt>
              <dd className="text-slate-600">{d.definition} <span className="text-xs text-slate-500">({d.formula})</span></dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
