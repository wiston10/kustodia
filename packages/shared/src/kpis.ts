/**
 * Indicadores por sede con definición formal. La misma definición la usan la API (cálculo), la web (tabla y ayuda)
 * y el informe descargable, para que un número signifique lo mismo en todas partes.
 */

export type KpiUnit = 'count' | 'percent' | 'money' | 'hours';
/** Hacia dónde es mejor el número; `null` = solo describe tamaño (no se marca mejor ni peor). */
export type KpiBetter = 'high' | 'low' | null;

export const SITE_KPI_KEYS = [
  'assets',
  'availability',
  'utilization',
  'loans',
  'onTime',
  'overdueNow',
  'openIncidents',
  'resolutionHours',
  'maintenanceCost',
  'lossValue',
  'inventoryValue',
] as const;
export type SiteKpiKey = (typeof SITE_KPI_KEYS)[number];

export interface KpiDefinition {
  key: SiteKpiKey;
  label: string;
  unit: KpiUnit;
  better: KpiBetter;
  /** Qué mide, en palabras (se muestra como ayuda y va en el informe). */
  definition: string;
  /** Cómo se calcula. */
  formula: string;
}

export const SITE_KPIS: KpiDefinition[] = [
  { key: 'assets', label: 'Activos', unit: 'count', better: null, definition: 'Activos de la sede que no están de baja, hoy.', formula: 'activos con estado distinto de baja' },
  {
    key: 'availability', label: 'Disponibilidad', unit: 'percent', better: 'high',
    definition: 'Parte de los activos que hoy se pueden usar: están disponibles o prestados, no en mantenimiento ni en traslado.',
    formula: '(disponibles + prestados) ÷ activos',
  },
  {
    key: 'utilization', label: 'Uso', unit: 'percent', better: 'high',
    definition: 'Parte del tiempo del periodo en que los activos estuvieron prestados.',
    formula: 'horas en préstamo dentro del periodo ÷ (activos × horas del periodo)',
  },
  { key: 'loans', label: 'Préstamos', unit: 'count', better: null, definition: 'Préstamos entregados desde la sede en el periodo.', formula: 'préstamos con entrega dentro del periodo' },
  {
    key: 'onTime', label: 'A tiempo', unit: 'percent', better: 'high',
    definition: 'De los préstamos del periodo, los que no pasaron la fecha límite más la gracia (devueltos o todavía afuera).',
    formula: 'préstamos sin retraso ÷ préstamos del periodo',
  },
  {
    key: 'overdueNow', label: 'Vencidos hoy', unit: 'count', better: 'low',
    definition: 'Préstamos de la sede que siguen afuera y ya pasaron la fecha límite más la gracia.',
    formula: 'préstamos abiertos con fecha límite + gracia < ahora',
  },
  { key: 'openIncidents', label: 'Incidencias abiertas', unit: 'count', better: 'low', definition: 'Incidencias abiertas o en curso de activos de la sede, hoy.', formula: 'incidencias en estado abierta o en curso' },
  {
    key: 'resolutionHours', label: 'Tiempo de resolución', unit: 'hours', better: 'low',
    definition: 'Promedio de horas entre abrir y cerrar las incidencias cerradas en el periodo.',
    formula: 'promedio (cierre − apertura) de incidencias cerradas en el periodo',
  },
  { key: 'maintenanceCost', label: 'Costo de mantenimiento', unit: 'money', better: 'low', definition: 'Costo de los mantenimientos que terminaron en el periodo.', formula: 'suma del costo de mantenimientos cerrados en el periodo' },
  { key: 'lossValue', label: 'Pérdidas', unit: 'money', better: 'low', definition: 'Valor de los activos dados de baja por pérdida, robo o daño total en el periodo.', formula: 'suma del valor de esas bajas' },
  { key: 'inventoryValue', label: 'Valor del inventario', unit: 'money', better: null, definition: 'Suma del valor registrado de los activos que no están de baja.', formula: 'suma del valor de los activos' },
];
export const SITE_KPI: Record<SiteKpiKey, KpiDefinition> = Object.fromEntries(SITE_KPIS.map((k) => [k.key, k])) as Record<SiteKpiKey, KpiDefinition>;

/** Lo que la API cuenta por sede, antes de volverlo indicadores. */
export interface SiteCounts {
  assets: number;
  usable: number;
  loanHours: number;
  loans: number;
  late: number;
  overdueNow: number;
  openIncidents: number;
  resolutionHours: number | null;
  maintenanceCost: number;
  lossValue: number;
  inventoryValue: number;
}
export type SiteKpiValues = Record<SiteKpiKey, number | null>;

export interface SiteKpiRow {
  /** `null` = activos sin sede asignada (solo aparece si hay). */
  siteId: string | null;
  name: string;
  values: SiteKpiValues;
}

export interface SiteComparison {
  from: string;
  to: string;
  days: number;
  sites: SiteKpiRow[];
  /** Toda la organización, calculada con la misma definición. */
  total: SiteKpiRow;
  definitions: KpiDefinition[];
}

/** Proporción entre 0 y 1; sin base (0) no hay indicador. */
export const ratio = (n: number, d: number) => (d > 0 ? Math.min(1, n / d) : null);

/** Convierte lo contado en indicadores, según las definiciones. `periodHours` = largo del periodo en horas. */
export function siteKpis(c: SiteCounts, periodHours: number): SiteKpiValues {
  return {
    assets: c.assets,
    availability: ratio(c.usable, c.assets),
    utilization: ratio(c.loanHours, c.assets * periodHours),
    loans: c.loans,
    onTime: ratio(c.loans - c.late, c.loans),
    overdueNow: c.overdueNow,
    openIncidents: c.openIncidents,
    resolutionHours: c.resolutionHours,
    maintenanceCost: c.maintenanceCost,
    lossValue: c.lossValue,
    inventoryValue: c.inventoryValue,
  };
}

/** Suma lo contado de varias sedes (el promedio de resolución se pondera por incidencias cerradas). */
export function sumCounts(rows: Array<SiteCounts & { closedIncidents: number }>): SiteCounts & { closedIncidents: number } {
  const z = { assets: 0, usable: 0, loanHours: 0, loans: 0, late: 0, overdueNow: 0, openIncidents: 0, resolutionHours: null as number | null, maintenanceCost: 0, lossValue: 0, inventoryValue: 0, closedIncidents: 0 };
  let weighted = 0;
  for (const r of rows) {
    for (const k of ['assets', 'usable', 'loanHours', 'loans', 'late', 'overdueNow', 'openIncidents', 'maintenanceCost', 'lossValue', 'inventoryValue', 'closedIncidents'] as const) z[k] += r[k];
    if (r.resolutionHours !== null) weighted += r.resolutionHours * r.closedIncidents;
  }
  z.resolutionHours = z.closedIncidents ? weighted / z.closedIncidents : null;
  return z;
}

/**
 * Las mejores y las peores sedes en un indicador (empatadas, todas). Solo si es comparable (tiene dirección), hay al
 * menos dos sedes con dato y no son todas iguales. Los ids de «Sin sede» van como ''.
 */
export function bestWorst(rows: SiteKpiRow[], key: SiteKpiKey): { best: string[]; worst: string[] } {
  const dir = SITE_KPI[key].better;
  const vals = rows.filter((r) => r.values[key] !== null).map((r) => ({ id: r.siteId ?? '', v: r.values[key] as number }));
  if (!dir || vals.length < 2) return { best: [], worst: [] };
  const top = dir === 'high' ? Math.max(...vals.map((x) => x.v)) : Math.min(...vals.map((x) => x.v));
  const bottom = dir === 'high' ? Math.min(...vals.map((x) => x.v)) : Math.max(...vals.map((x) => x.v));
  if (top === bottom) return { best: [], worst: [] };
  return { best: vals.filter((x) => x.v === top).map((x) => x.id), worst: vals.filter((x) => x.v === bottom).map((x) => x.id) };
}
