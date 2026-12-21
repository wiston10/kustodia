import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizeCode } from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import { isUniqueViolation } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, type Ctx } from './context';
import { addEvent } from './events';
import { toSite, toTransfer } from './mappers';
import { checkUsageLimit } from './entitlements';

/** Sede para un activo nuevo: la pedida, la de quien lo crea o la más antigua de la organización. */
export async function resolveSite(q: Queryable, ctx: Ctx, siteId?: string | null): Promise<string> {
  if (siteId) {
    const s = await q.query('SELECT id FROM sites WHERE id = $1 AND org_id = $2 AND is_active', [siteId, ctx.orgId]);
    if (!s.rows[0]) throw new AppError('BAD_REQUEST', 'La sede no existe o está inactiva.');
    return s.rows[0].id;
  }
  const { rows } = await q.query(
    `SELECT s.id FROM sites s LEFT JOIN users u ON u.id = $2 AND u.site_id = s.id
      WHERE s.org_id = $1 AND s.is_active ORDER BY (u.id IS NOT NULL) DESC, s.created_at, s.id LIMIT 1`,
    [ctx.orgId, ctx.userId]
  );
  if (!rows[0]) throw new AppError('CONFLICT', 'La organización no tiene sedes activas.');
  return rows[0].id;
}

const TRANSFER_SELECT = `
  SELECT t.*, f.name AS from_name, d.name AS to_name, u.name AS created_by_name,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('assetId', a.id, 'code', a.code, 'name', a.name, 'receivedAt', DATE_FORMAT(i.received_at, '%Y-%m-%dT%H:%i:%s.%fZ')) ORDER BY a.code)
            FROM transfer_items i JOIN assets a ON a.id = i.asset_id WHERE i.transfer_id = t.id) AS items
    FROM transfers t JOIN sites f ON f.id = t.from_site_id JOIN sites d ON d.id = t.to_site_id
    LEFT JOIN users u ON u.id = t.created_by`;

export async function siteRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  const siteBody = z.object({ name: z.string().trim().min(2).max(120), address: optText(200) });

  app.get('/sites', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { rows } = await db.pool.query(
      `SELECT s.*, (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.status <> 'baja') AS assets
         FROM sites s WHERE s.org_id = $1 ORDER BY s.is_active DESC, s.created_at, s.name`,
      [req.user.orgId]
    );
    return { items: rows.map(toSite) };
  });

  app.post('/sites', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const b = siteBody.parse(req.body);
    await checkUsageLimit(db.pool, req.user.orgId, 'sites', 1, clock.now());
    try {
      const { rows } = await db.pool.query('INSERT INTO sites (org_id, name, address) VALUES ($1,$2,$3) RETURNING *', [req.user.orgId, b.name, b.address]);
      reply.code(201);
      return toSite(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya existe una sede con ese nombre.');
      throw e;
    }
  });

  app.patch('/sites/:id', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = siteBody.extend({ isActive: z.boolean() }).partial().parse(req.body);
    const orgId = req.user.orgId;
    try {
      return await db.tx(async (c) => {
        // Se bloquean todas para no quedar sin ninguna sede activa con dos cambios a la vez.
        const all = (await c.query('SELECT * FROM sites WHERE org_id = $1 ORDER BY id FOR UPDATE', [orgId])).rows;
        const site = all.find((s) => s.id === id);
        if (!site) throw new AppError('NOT_FOUND', 'Sede no encontrada.');
        if (b.isActive === true && !site.is_active) await checkUsageLimit(c, orgId, 'sites', 1, clock.now());
        if (b.isActive === false && site.is_active) {
          if (all.filter((s) => s.is_active).length === 1) throw new AppError('CONFLICT', 'Debe quedar al menos una sede activa.');
          const busy = await c.query(
            `SELECT 1 FROM assets WHERE site_id = $1 AND status <> 'baja'
             UNION ALL SELECT 1 FROM transfers WHERE to_site_id = $1 AND status = 'en_transito' LIMIT 1`,
            [id]
          );
          if (busy.rowCount) throw new AppError('CONFLICT', 'La sede todavía tiene activos o traslados en camino. Trasládalos antes de cerrarla.');
          await c.query('UPDATE users SET site_id = NULL WHERE site_id = $1', [id]);
        }
        const { rows } = await c.query(
          'UPDATE sites SET name = coalesce($2, name), address = CASE WHEN $3 THEN $4 ELSE address END, is_active = coalesce($5, is_active) WHERE id = $1 RETURNING *',
          [id, b.name ?? null, 'address' in (req.body as object), b.address ?? null, b.isActive ?? null]
        );
        return toSite(rows[0]);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya existe una sede con ese nombre.');
      throw e;
    }
  });

  // --- Traslados
  const one = async (q: Queryable, id: string) => toTransfer((await q.query(`${TRANSFER_SELECT} WHERE t.id = $1`, [id])).rows[0]);

  app.get('/transfers', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { status } = z.object({ status: z.enum(['en_transito', 'recibido', 'cancelado']).optional() }).parse(req.query);
    const { rows } = await db.pool.query(
      `${TRANSFER_SELECT} WHERE t.org_id = $1 AND ($2 IS NULL OR t.status = $2) ORDER BY (t.status = 'en_transito') DESC, t.created_at DESC LIMIT 200`,
      [req.user.orgId, status ?? null]
    );
    return { items: rows.map(toTransfer) };
  });

  app.post('/transfers', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const body = z
      .object({ toSiteId: z.string().uuid(), assetCodes: z.array(z.string().trim().min(1).max(64)).min(1).max(200), notes: optText(1000) })
      .parse(req.body);
    const ctx = ctxOf(req);
    const codes = [...new Set(body.assetCodes.map(normalizeCode))];
    const transfer = await db.tx(async (c) => {
      const to = (await c.query('SELECT * FROM sites WHERE id = $1 AND org_id = $2 AND is_active LOCK IN SHARE MODE', [body.toSiteId, ctx.orgId])).rows[0];
      if (!to) throw new AppError('NOT_FOUND', 'Sede de destino no encontrada.');
      const assets = (await c.query('SELECT * FROM assets WHERE org_id = $1 AND code = ANY($2) ORDER BY id FOR UPDATE', [ctx.orgId, codes])).rows;
      const missing = codes.filter((code) => !assets.some((a) => a.code === code));
      if (missing.length) throw new AppError('NOT_FOUND', `No existen estos activos: ${missing.join(', ')}.`);
      const busy = assets.filter((a) => a.status !== 'disponible');
      if (busy.length) throw new AppError('NOT_AVAILABLE', `No están disponibles: ${busy.map((a) => `${a.code} (${a.status})`).join(', ')}.`);
      if (assets.some((a) => a.site_id !== assets[0].site_id)) throw new AppError('BAD_REQUEST', 'Todos los activos deben salir de la misma sede.');
      if (assets[0].site_id === to.id) throw new AppError('BAD_REQUEST', 'Los activos ya están en esa sede.');

      const at = clock.now();
      const id = (
        await c.query('INSERT INTO transfers (org_id, from_site_id, to_site_id, notes, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [
          ctx.orgId, assets[0].site_id, to.id, body.notes, ctx.userId, at,
        ])
      ).rows[0].id;
      for (const a of assets) {
        await c.query('INSERT INTO transfer_items (transfer_id, asset_id) VALUES ($1,$2)', [id, a.id]);
        await c.query(`UPDATE assets SET status = 'traslado', updated_at = now(3) WHERE id = $1`, [a.id]);
        await addEvent(c, { orgId: ctx.orgId, assetId: a.id, type: 'TRASLADO_SALIDA', actorId: ctx.userId, at, data: { destino: to.name } });
      }
      return one(c, id);
    });
    reply.code(201);
    return transfer;
  });

  const pending = async (c: Queryable, id: string, orgId: string) => {
    const t = (
      await c.query(
        `SELECT t.*, f.name AS from_name, d.name AS to_name FROM transfers t JOIN sites f ON f.id = t.from_site_id JOIN sites d ON d.id = t.to_site_id
          WHERE t.id = $1 AND t.org_id = $2 FOR UPDATE`,
        [id, orgId]
      )
    ).rows[0];
    if (!t) throw new AppError('NOT_FOUND', 'Traslado no encontrado.');
    if (t.status !== 'en_transito') throw new AppError('CONFLICT', 'El traslado ya está cerrado.');
    const items = (
      await c.query('SELECT a.id, a.code FROM transfer_items i JOIN assets a ON a.id = i.asset_id WHERE i.transfer_id = $1 AND i.received_at IS NULL FOR UPDATE', [id])
    ).rows as Array<{ id: string; code: string }>;
    return { t, items };
  };

  /** Recibe todo o solo lo que llegó; lo demás sigue en camino. */
  app.post('/transfers/:id/receive', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { assetCodes } = z.object({ assetCodes: z.array(z.string().trim().min(1).max(64)).min(1).max(200).optional() }).parse(req.body ?? {});
    const ctx = ctxOf(req);
    return db.tx(async (c) => {
      const { t, items } = await pending(c, id, ctx.orgId);
      const codes = assetCodes?.map(normalizeCode);
      const unknown = codes?.filter((code) => !items.some((i) => i.code === code)) ?? [];
      if (unknown.length) throw new AppError('BAD_REQUEST', `Estos activos no vienen pendientes en el traslado: ${unknown.join(', ')}.`);
      const arrived = codes ? items.filter((i) => codes.includes(i.code)) : items;
      const at = clock.now();
      for (const a of arrived) {
        await c.query('UPDATE transfer_items SET received_at = $3 WHERE transfer_id = $1 AND asset_id = $2', [id, a.id, at]);
        await c.query(`UPDATE assets SET status = 'disponible', site_id = $2, updated_at = now(3) WHERE id = $1`, [a.id, t.to_site_id]);
        await addEvent(c, { orgId: ctx.orgId, assetId: a.id, type: 'TRASLADO_LLEGADA', actorId: ctx.userId, at, data: { sede: t.to_name } });
      }
      if (arrived.length === items.length) {
        await c.query(`UPDATE transfers SET status = 'recibido', closed_by = $2, closed_at = $3 WHERE id = $1`, [id, ctx.userId, at]);
      }
      return one(c, id);
    });
  });

  /** Cancela lo que no ha llegado: vuelve a quedar disponible en la sede de origen. */
  app.post('/transfers/:id/cancel', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const ctx = ctxOf(req);
    return db.tx(async (c) => {
      const { t, items } = await pending(c, id, ctx.orgId);
      const at = clock.now();
      for (const a of items) {
        await c.query(`UPDATE assets SET status = 'disponible', updated_at = now(3) WHERE id = $1`, [a.id]);
        await addEvent(c, { orgId: ctx.orgId, assetId: a.id, type: 'TRASLADO_LLEGADA', actorId: ctx.userId, at, data: { sede: t.from_name, motivo: 'Traslado cancelado' } });
      }
      await c.query(`UPDATE transfers SET status = 'cancelado', closed_by = $2, closed_at = $3 WHERE id = $1`, [id, ctx.userId, at]);
      return one(c, id);
    });
  });
}
