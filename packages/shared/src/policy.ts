import { PLAN_ENTITLEMENTS } from './entitlements';
import type { LoanPolicy, Plan } from './types';

export const DEFAULT_POLICY: LoanPolicy = {
  maxOpenLoansPerBorrower: 3,
  autoBlockOnLate: true,
  blockDaysPerLateDay: 1,
  maxBlockDays: 30,
  graceMinutes: 15,
  damagedGoesToMaintenance: true,
};

export function resolvePolicy(partial: Partial<LoanPolicy> | null | undefined): LoanPolicy {
  return { ...DEFAULT_POLICY, ...(partial ?? {}) };
}

/** Activos permitidos por plan. Se definen en entitlements.ts; esto queda por compatibilidad. */
export const PLAN_ASSET_LIMITS: Record<Plan, number> = {
  gratis: PLAN_ENTITLEMENTS.gratis.assetLimit,
  basico: PLAN_ENTITLEMENTS.basico.assetLimit,
  pro: PLAN_ENTITLEMENTS.pro.assetLimit,
  empresarial: PLAN_ENTITLEMENTS.empresarial.assetLimit,
};

const DAY_MS = 86_400_000;

/**
 * Días de bloqueo por devolver tarde. 0 si está dentro de la gracia o la política no bloquea.
 * Cada día o fracción de retraso cuenta como un día completo.
 */
export function lateBlockDays(dueAt: Date, returnedAt: Date, policy: LoanPolicy): number {
  if (!policy.autoBlockOnLate) return 0;
  const lateMs = returnedAt.getTime() - dueAt.getTime() - policy.graceMinutes * 60_000;
  if (lateMs <= 0) return 0;
  const lateDays = Math.ceil(lateMs / DAY_MS);
  return Math.min(policy.maxBlockDays, lateDays * policy.blockDaysPerLateDay);
}

export function isOverdue(dueAt: string | Date, returnedAt: string | Date | null, now: Date = new Date()): boolean {
  return !returnedAt && new Date(dueAt).getTime() < now.getTime();
}
