import { PLAN_ASSET_LIMITS } from './policy';
import type { BillingProvider, Plan } from './types';

/** Planes que se pueden comprar en línea. "gratis" es el plan base y no se paga. */
export type PaidPlan = Exclude<Plan, 'gratis'>;
export const PAID_PLANS: PaidPlan[] = ['basico', 'pro', 'empresarial'];

export const PLAN_LABEL: Record<Plan, string> = { gratis: 'Gratis', basico: 'Básico', pro: 'Pro', empresarial: 'Empresarial' };

/** Precio mensual en pesos colombianos. Son valores iniciales: se cambian con PLAN_PRICES_COP en el .env. */
export const DEFAULT_PLAN_PRICES_COP: Record<PaidPlan, number> = { basico: 49_000, pro: 149_000, empresarial: 399_000 };

export const TRIAL_DAYS = 14;
/** Días que se mantiene el plan después de vencer el pago, para alcanzar a renovar. */
export const GRACE_DAYS = 3;

export interface PlanOffer {
  plan: Plan;
  label: string;
  assetLimit: number;
  /** Pesos colombianos por mes; 0 en el plan gratis. */
  priceCop: number;
}

export interface PublicPlans {
  plans: PlanOffer[];
  trialDays: number;
  signupOpen: boolean;
  providers: BillingProvider[];
  /** Enlaces a las tiendas; null mientras la app no esté publicada. */
  apps?: { ios: string | null; android: string | null };
}

/** "basico:59000,pro:180000" → precios por plan; lo que falte queda con el valor por defecto. */
export function parsePlanPrices(text: string | undefined): Record<PaidPlan, number> {
  const out = { ...DEFAULT_PLAN_PRICES_COP };
  for (const part of (text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [plan, price] = part.split(':').map((s) => s.trim());
    const value = Number(price);
    if (!PAID_PLANS.includes(plan as PaidPlan) || !Number.isInteger(value) || value <= 0) {
      throw new Error(`PLAN_PRICES_COP inválido: "${part}". Formato: basico:49000,pro:149000,empresarial:399000`);
    }
    out[plan as PaidPlan] = value;
  }
  return out;
}

export function planOffers(prices: Record<PaidPlan, number>): PlanOffer[] {
  return (Object.keys(PLAN_ASSET_LIMITS) as Plan[]).map((plan) => ({
    plan,
    label: PLAN_LABEL[plan],
    assetLimit: PLAN_ASSET_LIMITS[plan],
    priceCop: plan === 'gratis' ? 0 : prices[plan],
  }));
}

/** Suma meses de calendario en UTC; 31 ene + 1 mes = último día de febrero. */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
