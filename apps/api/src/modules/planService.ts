import { GRACE_DAYS, PLAN_ENTITLEMENTS, PLAN_ORDER } from '@kustodia/shared';
import type { Queryable } from '../db/db';

const DAY_MS = 86_400_000;

/**
 * Devuelve al plan gratis las organizaciones con la prueba o el pago vencidos. Los activos que ya
 * existen se conservan: solo se impide crear más allá del límite. Sin orgId revisa todas.
 * El límite de activos queda en el de Gratis, salvo una excepción vigente del super admin.
 */
export async function expirePlans(q: Queryable, now: Date, orgId?: string): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE organizations
        SET plan = 'gratis', billing_status = 'ninguna', billing_provider = NULL, plan_until = NULL
      WHERE plan_until IS NOT NULL
        AND CASE WHEN billing_status = 'activa' THEN plan_until <= $2 ELSE plan_until <= $1 END
        AND ($3 IS NULL OR id = $3)`,
    [now, new Date(now.getTime() - GRACE_DAYS * DAY_MS), orgId ?? null]
  );
  if (rowCount) await syncAssetLimits(q, now, orgId);
  return rowCount ?? 0;
}

/**
 * Deja organizations.asset_limit igual al límite efectivo: la excepción vigente más reciente o el del plan.
 * La columna es una copia que leen el panel, la consola y la web. Sin orgId, todas.
 */
export async function syncAssetLimits(q: Queryable, now: Date, orgId?: string) {
  const byPlan = PLAN_ORDER.map((p) => `WHEN '${p}' THEN ${PLAN_ENTITLEMENTS[p].assetLimit}`).join(' ');
  await q.query(
    `UPDATE organizations o SET asset_limit = COALESCE(
       (SELECT CAST(JSON_EXTRACT(x.value, '$') AS SIGNED) FROM org_entitlement_overrides x
         WHERE x.org_id = o.id AND x.kind = 'asset_limit' AND x.revoked_at IS NULL AND (x.expires_at IS NULL OR x.expires_at > $1)
         ORDER BY x.created_at DESC, x.id DESC LIMIT 1),
       CASE o.plan ${byPlan} END)
     WHERE ($2 IS NULL OR o.id = $2)`,
    [now, orgId ?? null]
  );
}

export async function countAssets(q: Queryable, orgId: string): Promise<number> {
  return (await q.query(`SELECT count(*) n FROM assets WHERE org_id = $1 AND status <> 'baja'`, [orgId])).rows[0].n;
}
