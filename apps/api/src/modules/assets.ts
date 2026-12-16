import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizeCode, suggestAssetCode } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { isUniqueViolation } from '../db/db';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, paging } from './context';
import { addEvent } from './events';
import { LOAN_SELECT, toAsset, toLoan, toMaintenance, toReservation } from './mappers';

const CONDITION = z.enum(['bueno', 'regular', 'danado']);
const STATUS = z.enum(['disponible', 'prestado', 'mantenimiento', 'baja']);

const assetBody = z.object({
  code: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1).max(150),
  categoryId: z.string().uuid().nullish(),
  brand: optText(80),
  model: optText(80),
  serial: optText(80),
  location: optText(120),
  condition: CONDITION.default('bueno'),
  value: z.number().nonnegative().max(1e12).nullish(),
  notes: optText(1000),
});

const listQuery = paging.extend({
  search: z.string().trim().max(100).optional(),
  status: STATUS.optional(),
  categoryId: z.string().uuid().optional(),
});

const ASSET_SELECT = `SELECT a.*, c.name AS category_name FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id`;

export async function assetRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/assets', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const q = listQuery.parse(req.query);
    const params: unknown[] = [req.user.orgId];
    const where = ['a.org_id = $1'];
    if (q.search) {
      params.push(`%${q.search}%`);
      where.push(`(a.name ILIKE $${params.length} OR a.code ILIKE $${params.length} OR a.serial ILIKE $${params.length})`);
    }
    if (q.status) {
      params.push(q.status);
      where.push(`a.status = $${params.length}`);
    } else {
      where.push(`a.status <> 'baja'`);
    }
    if (q.categoryId) {
      params.push(q.categoryId);
      where.push(`a.category_id = $${params.length}`);
    }
    const w = where.join(' AND ');
    const total = (await db.pool.query(`SELECT count(*)::int n FROM assets a WHERE ${w}`, params)).rows[0].n;
    params.push(q.pageSize, (q.page - 1) * q.pageSize);
    const { rows } = await db.pool.query(
      `${ASSET_SELECT} WHERE ${w} ORDER BY a.code LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return { items: rows.map(toAsset), total, page: q.page, pageSize: q.pageSize };
  });

  app.post('/assets', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const body = assetBody.parse(req.body);
    const ctx = ctxOf(req);
    const asset = await db.tx(async (c) => {
      // Bloquea la fila de la organización para contar activos sin carreras contra el límite del plan.
      const org = (await c.query('SELECT asset_limit, plan FROM organizations WHERE id = $1 FOR UPDATE', [ctx.orgId])).rows[0];
      const count = (await c.query(`SELECT count(*)::int n FROM assets WHERE org_id = $1 AND status <> 'baja'`, [ctx.orgId]))
        .rows[0].n;
      if (count >= org.asset_limit) {
        throw new AppError('PLAN_LIMIT', `Tu plan (${org.plan}) permite ${org.asset_limit} activos. Mejora el plan para agregar más.`, {
          assetLimit: org.asset_limit,
        });
      }
      let categoryName = 'Activo';
      if (body.categoryId) {
        const cat = (await c.query('SELECT name FROM asset_categories WHERE id = $1 AND org_id = $2', [body.categoryId, ctx.orgId])).rows[0];
        if (!cat) throw new AppError('BAD_REQUEST', 'La categoría no existe.');
        categoryName = cat.name;
      }
      let code = body.code ? normalizeCode(body.code) : '';
      if (!code) {
        const total = (await c.query('SELECT count(*)::int n FROM assets WHERE org_id = $1', [ctx.orgId])).rows[0].n;
        for (let seq = total + 1; ; seq++) {
          code = suggestAssetCode(categoryName, seq);
          const used = await c.query('SELECT 1 FROM assets WHERE org_id = $1 AND code = $2', [ctx.orgId, code]);
          if (!used.rowCount) break;
        }
      }
      let row;
      try {
        row = (
          await c.query(
            `INSERT INTO assets (org_id, category_id, code, name, brand, model, serial, location, condition, value, notes)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
            [ctx.orgId, body.categoryId ?? null, code, body.name, body.brand, body.model, body.serial, body.location, body.condition, body.value ?? null, body.notes]
          )
        ).rows[0];
      } catch (e) {
        if (isUniqueViolation(e)) throw new AppError('CONFLICT', `Ya existe un activo con el código ${code}.`);
        throw e;
      }
      await addEvent(c, { orgId: ctx.orgId, assetId: row.id, type: 'CREADO', actorId: ctx.userId, at: clock.now() });
      return { ...row, category_name: body.categoryId ? categoryName : null };
    });
    reply.code(201);
    return toAsset(asset);
  });

  async function detail(orgId: string, where: string, value: string) {
    const a = (await db.pool.query(`${ASSET_SELECT} WHERE a.org_id = $1 AND ${where} = $2`, [orgId, value])).rows[0];
    if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
    const [loan, maint, resv] = await Promise.all([
      db.pool.query(`${LOAN_SELECT} WHERE l.asset_id = $1 AND l.returned_at IS NULL`, [a.id]),
      db.pool.query('SELECT * FROM maintenance WHERE asset_id = $1 AND closed_at IS NULL', [a.id]),
      db.pool.query(
        `SELECT r.*, b.full_name AS borrower_name FROM reservations r JOIN borrowers b ON b.id = r.borrower_id
          WHERE r.asset_id = $1 AND r.status = 'activa' AND r.ends_at > now() ORDER BY r.starts_at`,
        [a.id]
      ),
    ]);
    return {
      asset: toAsset(a),
      currentLoan: loan.rows[0] ? toLoan(loan.rows[0]) : null,
      openMaintenance: maint.rows[0] ? toMaintenance(maint.rows[0]) : null,
      reservations: resv.rows.map(toReservation),
    };
  }

  app.get('/assets/:id', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { id } = idParam.parse(req.params);
    return detail(req.user.orgId, 'a.id', id);
  });

  app.get('/assets/by-code/:code', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { code } = z.object({ code: z.string().min(1).max(64) }).parse(req.params);
    return detail(req.user.orgId, 'a.code', normalizeCode(code));
  });

  app.patch('/assets/:id', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = assetBody.omit({ code: true }).partial().parse(req.body);
    const ctx = ctxOf(req);
    const fields: Record<string, unknown> = {
      name: body.name,
      category_id: body.categoryId,
      brand: body.brand,
      model: body.model,
      serial: body.serial,
      location: body.location,
      condition: body.condition,
      value: body.value,
      notes: body.notes,
    };
    const sets: string[] = [];
    const params: unknown[] = [id, ctx.orgId];
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
    if (!sets.length) throw new AppError('BAD_REQUEST', 'No hay cambios.');
    const row = await db.tx(async (c) => {
      const r = (
        await c.query(`UPDATE assets SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND org_id = $2 RETURNING *`, params)
      ).rows[0];
      if (!r) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      await addEvent(c, { orgId: ctx.orgId, assetId: id, type: 'ACTUALIZADO', actorId: ctx.userId, at: clock.now(), data: { campos: Object.keys(body) } });
      return r;
    });
    return toAsset(row);
  });

  app.post('/assets/:id/retire', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const ctx = ctxOf(req);
    const row = await db.tx(async (c) => {
      const a = (await c.query('SELECT * FROM assets WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, ctx.orgId])).rows[0];
      if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      if (a.status === 'prestado') throw new AppError('NOT_AVAILABLE', 'No se puede dar de baja un activo prestado.');
      const r = (await c.query(`UPDATE assets SET status = 'baja', updated_at = now() WHERE id = $1 RETURNING *`, [id])).rows[0];
      await addEvent(c, { orgId: ctx.orgId, assetId: id, type: 'DADO_DE_BAJA', actorId: ctx.userId, at: clock.now(), data: { motivo: reason } });
      return r;
    });
    return toAsset(row);
  });

  app.get('/assets/:id/history', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rows } = await db.pool.query(
      `SELECT e.id, e.type, e.at, e.loan_id, e.data, u.name AS actor_name, b.full_name AS borrower_name
         FROM asset_events e
         LEFT JOIN users u ON u.id = e.actor_id
         LEFT JOIN borrowers b ON b.id = e.borrower_id
        WHERE e.asset_id = $1 AND e.org_id = $2
        ORDER BY e.at DESC, e.id DESC LIMIT 500`,
      [id, req.user.orgId]
    );
    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        type: r.type,
        at: new Date(r.at).toISOString(),
        actorName: r.actor_name,
        borrowerName: r.borrower_name,
        loanId: r.loan_id,
        data: r.data,
      })),
    };
  });

  // --- Mantenimiento
  app.post('/assets/:id/maintenance', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const ctx = ctxOf(req);
    const rec = await db.tx(async (c) => {
      const a = (await c.query('SELECT * FROM assets WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, ctx.orgId])).rows[0];
      if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      if (a.status !== 'disponible') throw new AppError('NOT_AVAILABLE', `El activo está ${a.status}; debe estar disponible.`);
      const m = (
        await c.query('INSERT INTO maintenance (org_id, asset_id, reason, opened_by) VALUES ($1,$2,$3,$4) RETURNING *', [
          ctx.orgId, id, reason, ctx.userId,
        ])
      ).rows[0];
      await c.query(`UPDATE assets SET status = 'mantenimiento', updated_at = now() WHERE id = $1`, [id]);
      await addEvent(c, { orgId: ctx.orgId, assetId: id, type: 'MANTENIMIENTO_INICIO', actorId: ctx.userId, at: clock.now(), data: { motivo: reason } });
      return m;
    });
    reply.code(201);
    return toMaintenance(rec);
  });

  app.post('/maintenance/:id/close', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({ resolution: z.string().trim().min(3).max(1000), cost: z.number().nonnegative().max(1e12).nullish(), condition: CONDITION.default('bueno') })
      .parse(req.body);
    const ctx = ctxOf(req);
    const rec = await db.tx(async (c) => {
      const m = (await c.query('SELECT * FROM maintenance WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, ctx.orgId])).rows[0];
      if (!m) throw new AppError('NOT_FOUND', 'Mantenimiento no encontrado.');
      if (m.closed_at) throw new AppError('CONFLICT', 'El mantenimiento ya está cerrado.');
      const r = (
        await c.query(
          'UPDATE maintenance SET closed_at = now(), closed_by = $2, resolution = $3, cost = $4 WHERE id = $1 RETURNING *',
          [id, ctx.userId, body.resolution, body.cost ?? null]
        )
      ).rows[0];
      await c.query(`UPDATE assets SET status = 'disponible', condition = $2, updated_at = now() WHERE id = $1`, [m.asset_id, body.condition]);
      await addEvent(c, {
        orgId: ctx.orgId,
        assetId: m.asset_id,
        type: 'MANTENIMIENTO_FIN',
        actorId: ctx.userId,
        at: clock.now(),
        data: { resolucion: body.resolution, costo: body.cost ?? null },
      });
      return r;
    });
    return toMaintenance(rec);
  });

  app.get('/maintenance', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { open } = z.object({ open: z.enum(['true', 'false']).default('true') }).parse(req.query);
    const { rows } = await db.pool.query(
      `SELECT m.*, a.code AS asset_code, a.name AS asset_name FROM maintenance m JOIN assets a ON a.id = m.asset_id
        WHERE m.org_id = $1 ${open === 'true' ? 'AND m.closed_at IS NULL' : ''} ORDER BY m.opened_at DESC LIMIT 500`,
      [req.user.orgId]
    );
    return { items: rows.map((r) => ({ ...toMaintenance(r), assetCode: r.asset_code, assetName: r.asset_name })) };
  });
}
