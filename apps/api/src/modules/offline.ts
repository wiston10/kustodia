import type { FastifyInstance } from 'fastify';
import type { OfflineSnapshot } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { toCategory } from './mappers';

/** Lo mínimo para escanear sin internet: nada de correos, teléfonos ni valores. */
export async function offlineRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/offline/snapshot', { preHandler: app.requireAuth(ROLES.operate) }, async (req): Promise<OfflineSnapshot> => {
    const orgId = req.user.orgId;
    const now = clock.now();
    const [assets, borrowers, cats] = await Promise.all([
      db.pool.query(
        `SELECT a.code, a.name, a.status, a.category_id AS "categoryId", b.full_name AS holder
           FROM assets a LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL LEFT JOIN borrowers b ON b.id = l.borrower_id
          WHERE a.org_id = $1 AND a.status <> 'baja' ORDER BY a.code LIMIT 20000`,
        [orgId]
      ),
      db.pool.query(
        `SELECT b.code, b.card_code AS "cardCode", b.full_name AS "fullName",
                EXISTS (SELECT 1 FROM sanctions s WHERE s.borrower_id = b.id AND s.kind = 'bloqueo' AND s.lifted_at IS NULL
                          AND s.starts_at <= $2 AND (s.ends_at IS NULL OR s.ends_at > $2)) AS blocked
           FROM borrowers b WHERE b.org_id = $1 AND b.is_active ORDER BY b.code LIMIT 50000`,
        [orgId, now]
      ),
      db.pool.query('SELECT * FROM asset_categories WHERE org_id = $1 ORDER BY name', [orgId]),
    ]);
    return { at: now.toISOString(), assets: assets.rows, borrowers: borrowers.rows, categories: cats.rows.map(toCategory) };
  });
}
