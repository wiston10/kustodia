/**
 * Ciclo de vida y valor de un activo. Depreciación lineal: el valor de compra baja hasta el valor residual a lo largo
 * de la vida útil. Lo calcula la API para la ficha y los informes; aquí para que web y API den el mismo número.
 */

const DAY_MS = 86_400_000;
const MONTH_MS = 30.436875 * DAY_MS; // mes promedio (365,2425 / 12 días)
/** Días antes del fin de la garantía en que se avisa. */
export const WARRANTY_NOTICE_DAYS = 30;

export type WarrantyState = 'vigente' | 'por_vencer' | 'vencida';

export interface LifecycleInput {
  value?: number | null;
  purchasedOn?: string | null;
  warrantyUntil?: string | null;
  usefulLifeMonths?: number | null;
  residualValue?: number | null;
}

export interface AssetLifecycle {
  /** Valor en libros hoy; null si falta el valor de compra, la fecha o la vida útil. */
  bookValue: number | null;
  /** 0 a 1: cuánto de la vida útil ya pasó. */
  lifeUsed: number | null;
  /** Fecha (AAAA-MM-DD) en que termina la vida útil. */
  lifeEndsOn: string | null;
  warranty: WarrantyState | null;
  /** Días que le quedan a la garantía (negativo si ya venció). */
  warrantyDaysLeft: number | null;
  /** Suma de los costos de mantenimiento registrados. */
  maintenanceCost: number;
  /** Compra + mantenimiento. */
  totalCost: number | null;
}

/** 'AAAA-MM-DD' a medianoche UTC. */
const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);
const round = (n: number) => Math.round(n * 100) / 100;

export function assetLifecycle(a: LifecycleInput, now: Date, maintenanceCost = 0): AssetLifecycle {
  const value = a.value ?? null;
  let bookValue: number | null = null;
  let lifeUsed: number | null = null;
  let lifeEndsOn: string | null = null;
  if (a.purchasedOn && a.usefulLifeMonths) {
    const start = day(a.purchasedOn);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + a.usefulLifeMonths);
    lifeEndsOn = end.toISOString().slice(0, 10);
    lifeUsed = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (a.usefulLifeMonths * MONTH_MS)));
    if (value !== null) {
      const residual = Math.min(value, Math.max(0, a.residualValue ?? 0));
      bookValue = round(value - (value - residual) * lifeUsed);
    }
  }
  let warranty: WarrantyState | null = null;
  let warrantyDaysLeft: number | null = null;
  if (a.warrantyUntil) {
    const today = day(now.toISOString());
    warrantyDaysLeft = Math.round((day(a.warrantyUntil).getTime() - today.getTime()) / DAY_MS);
    warranty = warrantyDaysLeft < 0 ? 'vencida' : warrantyDaysLeft <= WARRANTY_NOTICE_DAYS ? 'por_vencer' : 'vigente';
  }
  const cost = round(maintenanceCost);
  return { bookValue, lifeUsed, lifeEndsOn, warranty, warrantyDaysLeft, maintenanceCost: cost, totalCost: value === null ? null : round(value + cost) };
}
