import type { FastifyInstance } from 'fastify';
import type { AssetStatus, DashboardStats } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { LOAN_SELECT, toLoan } from './mappers';

export async function dashboardRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/dashboard', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const orgId = req.user.orgId;
    const now = clock.now();
    const [statusRows, org, loans, blocked, recent, overdue] = await Promise.all([
      db.pool.query('SELECT status, count(*)::int n FROM assets WHERE org_id = $1 GROUP BY status', [orgId]),
      db.pool.query('SELECT asset_limit FROM organizations WHERE id = $1', [orgId]),
      db.pool.query(
        `SELECT count(*)::int open, count(*) FILTER (WHERE due_at < $2)::int overdue FROM loans WHERE org_id = $1 AND returned_at IS NULL`,
        [orgId, now]
      ),
      db.pool.query(
        `SELECT count(DISTINCT borrower_id)::int n FROM sanctions WHERE org_id = $1 AND kind = 'bloqueo' AND lifted_at IS NULL
           AND starts_at <= $2 AND (ends_at IS NULL OR ends_at > $2)`,
        [orgId, now]
      ),
      db.pool.query(`SELECT count(*)::int n FROM loans WHERE org_id = $1 AND checked_out_at > $2`, [orgId, new Date(now.getTime() - 30 * 86_400_000)]),
      db.pool.query(`${LOAN_SELECT} WHERE l.org_id = $1 AND l.returned_at IS NULL AND l.due_at < $2 ORDER BY l.due_at LIMIT 10`, [orgId, now]),
    ]);
    const assets: Record<AssetStatus, number> = { disponible: 0, prestado: 0, mantenimiento: 0, traslado: 0, baja: 0 };
    for (const r of statusRows.rows) assets[r.status as AssetStatus] = r.n;
    const stats: DashboardStats = {
      assets,
      assetLimit: org.rows[0].asset_limit,
      openLoans: loans.rows[0].open,
      overdueLoans: loans.rows[0].overdue,
      blockedBorrowers: blocked.rows[0].n,
      loansLast30Days: recent.rows[0].n,
    };
    return { stats, overdue: overdue.rows.map((r) => toLoan(r, now)) };
  });
}
