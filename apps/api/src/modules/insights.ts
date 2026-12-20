import type { FastifyInstance } from 'fastify';
import { lateRisk, resolvePolicy, unitsToBuy, type BorrowerHistory, type Insights, type LoanRisk, type PurchaseHint } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { bucketsBetween, localMidnight, percentile } from '../lib/zoned';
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
         SELECT borrower_id, returned_at, coalesce(returned_at, $2) > due_at + INTERVAL ($4) MINUTE AS late
           FROM loans WHERE org_id = $1 AND checked_out_at >= $3 AND (returned_at IS NOT NULL OR due_at + INTERVAL ($4) MINUTE < $2)),
       lost AS (
         SELECT last.borrower_id, count(*) n FROM (
           SELECT a.retired_at, l.borrower_id, l.returned_at, ROW_NUMBER() OVER (PARTITION BY a.id ORDER BY l.checked_out_at DESC) rn
             FROM assets a JOIN loans l ON l.asset_id = a.id AND l.checked_out_at <= a.retired_at
            WHERE a.org_id = $1 AND a.status = 'baja' AND a.retire_kind IN ('perdida','robo')) last
          WHERE last.rn = 1 AND (last.returned_at IS NULL OR last.returned_at >= last.retired_at - INTERVAL 1 DAY)
          GROUP BY last.borrower_id),
       ids AS (SELECT borrower_id FROM l UNION SELECT borrower_id FROM lost)
       SELECT ids.borrower_id AS id, count(l.borrower_id) loans, CAST(count(CASE WHEN l.late THEN 1 END) AS SIGNED) late,
              CAST(count(CASE WHEN l.late AND l.returned_at IS NULL THEN 1 END) AS SIGNED) AS "overdueNow", CAST(coalesce(max(lost.n), 0) AS SIGNED) losses
         FROM ids LEFT JOIN l ON l.borrower_id = ids.borrower_id LEFT JOIN lost ON lost.borrower_id = ids.borrower_id GROUP BY ids.borrower_id`,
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
      `SELECT l.id, l.due_at, l.borrower_id, a.name, a.code, CAST(a.value AS DOUBLE) AS value, b.full_name FROM loans l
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
    // Un renglón por día local; la ocupación pico se calcula aquí (MySQL no tiene percentile_cont como agregado)
    const days = bucketsBetween(from, now, tz, 'day').map((d) => localMidnight(d, tz));
    const dayList = days.map((_, i) => (i ? `UNION ALL SELECT $${i + 4}` : `SELECT CAST($${i + 4} AS DATETIME(3)) AS d`)).join(' ');
    const { rows } = await db.pool.query(
      `WITH days AS (${dayList}),
       units AS (SELECT c.id, c.name, count(a.id) units, CAST(avg(a.value) AS DOUBLE) AS avg_value FROM asset_categories c
                   JOIN assets a ON a.category_id = c.id AND a.status <> 'baja' WHERE c.org_id = $1 GROUP BY c.id, c.name),
       busy AS (SELECT a.category_id, days.d, count(DISTINCT l.asset_id) n FROM days
                   JOIN loans l ON l.org_id = $1 AND l.checked_out_at >= $2 - INTERVAL 1 YEAR AND l.checked_out_at < days.d + INTERVAL 1 DAY AND coalesce(l.returned_at, $3) >= days.d
                   JOIN assets a ON a.id = l.asset_id AND a.status <> 'baja' GROUP BY 1, 2),
       rej AS (SELECT a.category_id, count(*) n FROM requests r JOIN assets a ON a.id = r.asset_id
                WHERE r.org_id = $1 AND r.kind = 'prestamo' AND r.status = 'rechazada' AND r.created_at >= $2 GROUP BY 1)
       SELECT u.name AS category, u.units, u.avg_value, count(b.d) AS active_days, GROUP_CONCAT(b.n) AS busy,
              CAST(count(CASE WHEN b.n >= u.units THEN 1 END) AS SIGNED) AS full_days, CAST(coalesce(max(rej.n), 0) AS SIGNED) AS rejected
         FROM units u LEFT JOIN busy b ON b.category_id = u.id LEFT JOIN rej ON rej.category_id = u.id GROUP BY u.id, u.name, u.units, u.avg_value`,
      [orgId, from, now, ...days]
    );
    for (const r of rows) r.peak = percentile(r.busy ? String(r.busy).split(',').map(Number) : [], 0.9);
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
