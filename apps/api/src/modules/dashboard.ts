import type { FastifyInstance } from 'fastify';
import { WARRANTY_NOTICE_DAYS, type AssetStatus, type AttentionItem, type DashboardStats, type Feature, type UserRole } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { getOrganizationEntitlements } from './entitlements';
import { LOAN_SELECT, toLoan } from './mappers';

const DAY_MS = 86_400_000;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export async function dashboardRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/dashboard', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const orgId = req.user.orgId;
    const now = clock.now();
    const [statusRows, org, loans, blocked, recent, overdue] = await Promise.all([
      db.pool.query('SELECT status, count(*) n FROM assets WHERE org_id = $1 GROUP BY status', [orgId]),
      db.pool.query('SELECT asset_limit FROM organizations WHERE id = $1', [orgId]),
      db.pool.query(
        `SELECT count(*) open, CAST(count(CASE WHEN due_at < $2 THEN 1 END) AS SIGNED) overdue, min(CASE WHEN due_at < $2 THEN due_at END) oldest_overdue
           FROM loans WHERE org_id = $1 AND returned_at IS NULL`,
        [orgId, now]
      ),
      db.pool.query(
        `SELECT count(DISTINCT borrower_id) n FROM sanctions WHERE org_id = $1 AND kind = 'bloqueo' AND lifted_at IS NULL
           AND starts_at <= $2 AND (ends_at IS NULL OR ends_at > $2)`,
        [orgId, now]
      ),
      db.pool.query(`SELECT count(*) n FROM loans WHERE org_id = $1 AND checked_out_at > $2`, [orgId, new Date(now.getTime() - 30 * DAY_MS)]),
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
    const attention = await attentionItems(db, orgId, req.user.role, now, stats, iso(loans.rows[0].oldest_overdue));
    return { stats, overdue: overdue.rows.map((r) => toLoan(r, now)), attention };
  });
}

/**
 * Lo que requiere intervención, de lo más urgente a lo menos. Solo cuenta lo que ya registran los módulos
 * (préstamos, solicitudes, Habeas Data, traslados, mantenimiento, reservas y plan): no tiene reglas propias.
 * Cada rol ve solo lo que puede resolver.
 */
async function attentionItems(db: Db, orgId: string, role: UserRole, now: Date, stats: DashboardStats, oldestOverdue: string | null): Promise<AttentionItem[]> {
  const operate = role !== 'consulta';
  const manage = role === 'owner' || role === 'admin';
  const soon = new Date(now.getTime() + DAY_MS);
  // Solo avisa de lo que el plan incluye: una sección cerrada no se puede resolver desde el panel
  const { entitlements } = await getOrganizationEntitlements(db.pool, orgId, now);
  const has = (f: Feature) => entitlements.enabledFeatures.includes(f);
  const none = Promise.resolve(null);
  const today = now.toISOString().slice(0, 10);
  const [requests, privacy, transfers, maintenance, reservations, warranties] = await Promise.all([
    operate && has('solicitudes')
      ? db.pool.query(`SELECT count(*) n, min(created_at) oldest FROM requests WHERE org_id = $1 AND status = 'pendiente'`, [orgId])
      : none,
    manage && has('habeas_data')
      ? db.pool.query(
          `SELECT count(*) n, min(due_on) oldest, CAST(count(CASE WHEN due_on < $2 THEN 1 END) AS SIGNED) late
             FROM privacy_requests WHERE org_id = $1 AND closed_at IS NULL AND due_on <= $3`,
          [orgId, now.toISOString().slice(0, 10), new Date(now.getTime() + 3 * DAY_MS).toISOString().slice(0, 10)]
        )
      : none,
    has('multisede') ? db.pool.query(`SELECT count(*) n, min(created_at) oldest FROM transfers WHERE org_id = $1 AND status = 'en_transito'`, [orgId]) : none,
    has('mantenimiento') ? db.pool.query(`SELECT count(*) n, min(opened_at) oldest FROM maintenance WHERE org_id = $1 AND closed_at IS NULL`, [orgId]) : none,
    operate && has('reservas')
      ? db.pool.query(`SELECT count(*) n, min(starts_at) oldest FROM reservations WHERE org_id = $1 AND status = 'activa' AND starts_at >= $2 AND starts_at < $3`, [
          orgId,
          now,
          soon,
        ])
      : none,
    manage
      ? db.pool.query(
          `SELECT count(*) n, min(warranty_until) oldest FROM assets
            WHERE org_id = $1 AND status <> 'baja' AND warranty_until >= $2 AND warranty_until <= $3`,
          [orgId, today, new Date(now.getTime() + WARRANTY_NOTICE_DAYS * DAY_MS).toISOString().slice(0, 10)]
        )
      : none,
  ]);
  const ageDays = (d: string | null) => (d ? (now.getTime() - new Date(d).getTime()) / DAY_MS : 0);
  const items: AttentionItem[] = [];
  const add = (kind: AttentionItem['kind'], count: number, severity: AttentionItem['severity'], oldestAt: string | null) => {
    if (count > 0) items.push({ kind, count: Number(count), severity, oldestAt });
  };

  add('prestamos_vencidos', stats.overdueLoans, 'alta', oldestOverdue);
  if (privacy) {
    const p = privacy.rows[0];
    add('habeas_data', p.n, p.late > 0 ? 'alta' : 'media', iso(p.oldest));
  }
  if (requests) add('solicitudes_pendientes', requests.rows[0].n, 'media', iso(requests.rows[0].oldest));
  if (transfers) {
    const t = transfers.rows[0];
    add('traslados_en_transito', t.n, ageDays(iso(t.oldest)) > 3 ? 'media' : 'baja', iso(t.oldest));
  }
  if (maintenance) {
    const m = maintenance.rows[0];
    add('mantenimiento_abierto', m.n, ageDays(iso(m.oldest)) > 7 ? 'media' : 'baja', iso(m.oldest));
  }
  if (warranties) add('garantias_por_vencer', warranties.rows[0].n, 'baja', iso(warranties.rows[0].oldest));
  if (reservations) add('reservas_proximas', reservations.rows[0].n, 'baja', iso(reservations.rows[0].oldest));
  if (manage) {
    const inUse = stats.assets.disponible + stats.assets.prestado + stats.assets.mantenimiento + stats.assets.traslado;
    if (inUse >= stats.assetLimit * 0.9) add('limite_plan', inUse, inUse >= stats.assetLimit ? 'alta' : 'media', null);
  }
  const order = { alta: 0, media: 1, baja: 2 };
  return items.sort((a, b) => order[a.severity] - order[b.severity]);
}
