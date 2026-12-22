import { PAID_PLANS, type PaidPlan } from './plans';
import type { Plan } from './types';

/** Resumen comercial de la plataforma (consola del super admin). Montos en pesos colombianos. */
export interface CommercialSummary {
  /** Ingreso mensual recurrente estimado: organizaciones que pagan hoy × precio mensual vigente de su plan. */
  mrrCop: number;
  revenue: { last30Cop: number; previous30Cop: number; payments30: number };
  counts: { organizations: number; paying: number; trials: number; free: number; suspended: number; new30: number };
  byPlan: Array<{ plan: Plan; organizations: number; paying: number; mrrCop: number }>;
  /** Pruebas que terminan en 7 días o menos. */
  trialsEnding: CommercialOrg[];
  /** Planes pagos que vencen en 14 días o menos (para recordar la renovación). */
  renewals: CommercialOrg[];
  /** Usan el 80 % o más de sus activos: candidatas a subir de plan. */
  nearLimit: CommercialOrg[];
}
export interface CommercialOrg {
  id: string;
  name: string;
  plan: Plan;
  ownerEmail: string | null;
  planUntil: string | null;
  assets: number;
  assetLimit: number;
}

export const NEAR_LIMIT = 0.8;
export const TRIAL_ENDING_DAYS = 7;
export const RENEWAL_DAYS = 14;

/** ¿Paga hoy? Plan pago con cobro activo y vigente. Las pruebas y las suspendidas no cuentan. */
export const isPaying = (o: { plan: Plan; billingStatus: string; isActive: boolean; planUntil: Date | null }, now: Date) =>
  o.isActive && o.plan !== 'gratis' && o.billingStatus === 'activa' && (!o.planUntil || o.planUntil > now);

export const isNearLimit = (assets: number, limit: number) => limit > 0 && assets / limit >= NEAR_LIMIT;

/** Ingreso mensual de las que pagan, por plan. */
export function mrrByPlan(orgs: Array<{ plan: Plan; paying: boolean }>, prices: Record<PaidPlan, number>) {
  const out = Object.fromEntries(PAID_PLANS.map((p) => [p, 0])) as Record<PaidPlan, number>;
  for (const o of orgs) {
    if (!o.paying || o.plan === 'gratis') continue;
    const plan = o.plan as PaidPlan;
    out[plan] += prices[plan];
  }
  return out;
}
