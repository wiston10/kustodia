import { GRACE_DAYS, PLAN_ASSET_LIMITS } from '@kustodia/shared';
import type { Queryable } from '../db/db';
import { AppError } from '../lib/errors';

const DAY_MS = 86_400_000;

/**
 * Devuelve al plan gratis las organizaciones con la prueba o el pago vencidos. Los activos que ya
 * existen se conservan: solo se impide crear más allá del límite. Sin orgId revisa todas.
 */
export async function expirePlans(q: Queryable, now: Date, orgId?: string): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE organizations
        SET plan = 'gratis', asset_limit = $2, billing_status = 'ninguna', billing_provider = NULL, plan_until = NULL
      WHERE plan_until IS NOT NULL
        AND CASE WHEN billing_status = 'activa' THEN plan_until <= $3::timestamptz ELSE plan_until <= $1::timestamptz END
        AND ($4::uuid IS NULL OR id = $4)`,
    [now, PLAN_ASSET_LIMITS.gratis, new Date(now.getTime() - GRACE_DAYS * DAY_MS), orgId ?? null]
  );
  return rowCount ?? 0;
}

/** Bloquea la organización y confirma que caben `adding` activos más. Llamar dentro de una transacción. */
export async function assertAssetCapacity(c: Queryable, orgId: string, adding: number, now: Date) {
  if (adding <= 0) return;
  await expirePlans(c, now, orgId);
  const org = (await c.query('SELECT asset_limit, plan FROM organizations WHERE id = $1 FOR UPDATE', [orgId])).rows[0];
  const used = await countAssets(c, orgId);
  if (used + adding > org.asset_limit) {
    throw new AppError('PLAN_LIMIT', `Tu plan (${org.plan}) permite ${org.asset_limit} activos y ya tienes ${used}. Mejora el plan para agregar más.`, {
      assetLimit: org.asset_limit,
      used,
    });
  }
}

export async function countAssets(q: Queryable, orgId: string): Promise<number> {
  return (await q.query(`SELECT count(*)::int n FROM assets WHERE org_id = $1 AND status <> 'baja'`, [orgId])).rows[0].n;
}
