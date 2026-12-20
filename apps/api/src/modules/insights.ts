import type { FastifyInstance } from 'fastify';
import { lateRisk, resolvePolicy, unitsToBuy, type BorrowerHistory, type Insights, type LoanRisk, type PurchaseHint } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { idParam } from './context';

const DAY = 86_400_000;
const USAGE_DAYS = 90;
const LOST_AFTER_DAYS = 14;

export function createInsights(db: Db, clock: Clock) {
  const orgOf = async (orgId: string) => {
    const o = (await db.pool.query('SELECT timezone, policy FROM organizations WHERE id = $1', [orgId])).rows[0];
    return { tz: o.timezone as string, grace: resolvePolicy(o.policy).graceMinutes };
  };

  /** Historial de un año por persona y tasa general de retrasos. */
  async function history(orgId: string, grace: number) {
    const now = clock.now();
    const { rows } = await db.pool.query(
      `WITH l AS (
         SELECT borrower_id, returned_at, coalesce(returned_at, $2) > due_at + make_interval(mins => $4) AS late
           FROM loans WHERE org_id = $1 AND checked_out_at >= $3 AND (returned_at IS NOT NULL OR due_at + make_interval(mins => $4) < $2)),
       lost AS (
         SELECT last.borrower_id, count(*)::int n FROM assets a
           JOIN LATERAL (SELECT borrower_id, returned_at FROM loans WHERE asset_id = a.id AND checked_out_at <= a.retired_at ORDER BY checked_out_at DESC LIMIT 1) last ON TRUE
          WHERE a.org_id = $1 AND a.status = 'baja' AND a.retire_kind IN ('perdida','robo') AND (last.returned_at IS NULL OR last.returned_at >= a.retired_at - interval '1 day')
          GROUP BY 1)
       SELECT coalesce(l.borrower_id, lost.borrower_id) AS id, count(l.borrower_id)::int loans, count(*) FILTER (WHERE l.late)::int late,
              count(*) FILTER (WHERE l.late AND l.returned_at IS NULL)::int AS "overdueNow", coalesce(max(lost.n), 0)::int losses
         FROM l FULL JOIN lost ON lost.borrower_id = l.borrower_id GROUP BY 1`,
      [orgId, now, new Date(now.getTime() - 365 * DAY), grace]
    );
    const byId = new Map<string, BorrowerHistory>(rows.map(({ id, ...h }) => [id, h]));
    const total = rows.reduce((s, r) => s + r.loans, 0);
    return { byId, rate: total ? rows.reduce((s, r) => s + r.late, 0) / total : 0 };
  }
  const NONE: BorrowerHistory = { loans: 0, late: 0, overdueNow: 0, losses: 0 };

  async function loansAtRisk(orgId: string) {
    const { grace } = await orgOf(orgId);
    const now = clock.now();
    const h = await history(orgId, grace);
    const { rows } = await db.pool.query(
      `SELECT l.id, l.due_at, l.borrower_id, a.name, a.code, a.value::float AS value, b.full_name FROM loans l
         JOIN assets a ON a.id = l.asset_id JOIN borrowers b ON b.id = l.borrower_id WHERE l.org_id = $1 AND l.returned_at IS NULL`,
      [orgId]
    );
    const loans = rows
      .map((l): LoanRisk => {
        const own = h.byId.get(l.borrower_id) ?? NONE;
        const r = lateRisk(own, h.rate);
        const overdueDays = (now.getTime() - l.due_at.getTime()) / DAY;
        const reasons = overdueDays >= 1 ? [`Venció hace ${Math.floor(overdueDays)} ${Math.floor(overdueDays) === 1 ? 'día' : 'días'}`, ...r.reasons] : r.reasons;
        return {
          ...r, reasons, loanId: l.id, assetName: l.name, assetCode: l.code, borrowerId: l.borrower_id, borrowerName: l.full_name, dueAt: l.due_at.toISOString(),
          isOverdue: overdueDays > 0, mayBeLost: overdueDays >= LOST_AFTER_DAYS || (overdueDays > 0 && own.losses > 0), value: l.value,
        };
      })
      .filter((l) => l.level !== 'bajo' || l.mayBeLost)
      .sort((a, b) => Number(b.mayBeLost) - Number(a.mayBeLost) || b.late - a.late || a.dueAt.localeCompare(b.dueAt));
    return { orgLateRate: Math.round(h.rate * 100) / 100, loans: loans.slice(0, 100) };
  }

  async function purchases(orgId: string): Promise<{ days: number; items: PurchaseHint[] }> {
    const { tz } = await orgOf(orgId);
    const now = clock.now();
    const from = new Date(now.getTime() - USAGE_DAYS * DAY);
    const { rows } = await db.pool.query(
      `WITH days AS (SELECT g AT TIME ZONE $4 AS d FROM generate_series(date_trunc('day', $2::timestamptz AT TIME ZONE $4), $3::timestamptz AT TIME ZONE $4, '1 day') g),
       units AS (SELECT c.id, c.name, count(a.id)::int units, avg(a.value)::float AS avg_value FROM asset_categories c
                   JOIN assets a ON a.category_id = c.id AND a.status <> 'baja' WHERE c.org_id = $1 GROUP BY c.id),
       busy AS (SELECT a.category_id, days.d, count(DISTINCT l.asset_id)::int n FROM days
                   JOIN loans l ON l.org_id = $1 AND l.checked_out_at >= $2::timestamptz - interval '1 year' AND l.checked_out_at < days.d + interval '1 day' AND coalesce(l.returned_at, $3) >= days.d
                   JOIN assets a ON a.id = l.asset_id AND a.status <> 'baja' GROUP BY 1, 2),
       rej AS (SELECT a.category_id, count(*)::int n FROM requests r JOIN assets a ON a.id = r.asset_id
                WHERE r.org_id = $1 AND r.kind = 'prestamo' AND r.status = 'rechazada' AND r.created_at >= $2 GROUP BY 1)
       SELECT u.name AS category, u.units, u.avg_value, count(b.d)::int AS active_days, coalesce(percentile_cont(0.9) WITHIN GROUP (ORDER BY b.n), 0)::float AS peak,
              count(*) FILTER (WHERE b.n >= u.units)::int AS full_days, coalesce(max(rej.n), 0)::int AS rejected
         FROM units u LEFT JOIN busy b ON b.category_id = u.id LEFT JOIN rej ON rej.category_id = u.id GROUP BY u.id, u.name, u.units, u.avg_value`,
      [orgId, from, now, tz]
    );
    const items = rows
      .map((r): PurchaseHint => {
        // Menos de una semana de uso no alcanza para recomendar un gasto
        const buy = r.active_days >= 7 ? unitsToBuy(r.units, r.peak, r.rejected) : 0;
        return {
          category: r.category, units: r.units, peak: Math.round(r.peak * 10) / 10, occupancy: Math.round((r.peak / r.units) * 100) / 100,
          fullDays: r.full_days, rejected: r.rejected, buy, estimatedCost: buy && r.avg_value ? Math.round(buy * r.avg_value) : null,
        };
      })
      .sort((a, b) => b.buy - a.buy || b.occupancy - a.occupancy);
    return { days: USAGE_DAYS, items };
  }

  async function borrowerRisk(orgId: string, id: string) {
    const { grace } = await orgOf(orgId);
    const h = await history(orgId, grace);
    const own = h.byId.get(id) ?? NONE;
    return { ...lateRisk(own, h.rate), history: own };
  }
  return { loansAtRisk, purchases, borrowerRisk };
}
export type InsightService = ReturnType<typeof createInsights>;

export async function insightRoutes(app: FastifyInstance, { db, insights }: { db: Db; insights: InsightService }) {
  const read = { preHandler: app.requireAuth(ROLES.operate) };
  app.get('/insights', read, async (req): Promise<Insights> => {
    const [risk, purchases] = await Promise.all([insights.loansAtRisk(req.user.orgId), insights.purchases(req.user.orgId)]);
    return { ...risk, purchases };
  });
  app.get('/borrowers/:id/risk', read, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = await db.pool.query('SELECT 1 FROM borrowers WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!b.rowCount) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    return insights.borrowerRisk(req.user.orgId, id);
  });
}
