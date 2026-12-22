import type { FastifyInstance } from 'fastify';
import type { Client } from '../db/db';
import { z } from 'zod';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, type Ctx } from './context';
import { emitEvent } from './domainEvents';
import { addEvent } from './events';
import { LOAN_SELECT, toLoan, toReservation } from './mappers';

const RES_SELECT = `SELECT r.*, a.name AS asset_name, a.code AS asset_code, b.full_name AS borrower_name, b.code AS borrower_code
  FROM reservations r JOIN assets a ON a.id = r.asset_id JOIN borrowers b ON b.id = r.borrower_id`;

/** Reserva un activo dentro de una transacción, si está libre en ese horario. */
export async function createReservation(c: Client, ctx: Ctx, clock: Clock, body: { assetId: string; borrowerId: string; startsAt: Date; endsAt: Date }) {
  const { startsAt, endsAt } = body;
  if (endsAt <= startsAt) throw new AppError('BAD_REQUEST', 'La reserva debe terminar después de empezar.');
  if (endsAt <= clock.now()) throw new AppError('BAD_REQUEST', 'La reserva ya habría terminado.');

  // Bloquear el activo evita que dos reservas que se cruzan entren al mismo tiempo.
  const asset = (await c.query('SELECT * FROM assets WHERE id = $1 AND org_id = $2 FOR UPDATE', [body.assetId, ctx.orgId])).rows[0];
  if (!asset) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
  if (asset.status === 'baja') throw new AppError('NOT_AVAILABLE', 'El activo está dado de baja.');
  const borrower = (await c.query('SELECT * FROM borrowers WHERE id = $1 AND org_id = $2', [body.borrowerId, ctx.orgId])).rows[0];
  if (!borrower) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
  if (!borrower.is_active) throw new AppError('BORROWER_BLOCKED', `${borrower.full_name} está inactivo.`);

  const overlap = await c.query(
    `SELECT 1 FROM reservations WHERE asset_id = $1 AND status = 'activa' AND starts_at < $3 AND ends_at > $2`,
    [asset.id, startsAt, endsAt]
  );
  if (overlap.rowCount) throw new AppError('RESERVED', 'Ya hay una reserva para ese activo en ese horario.');
  const loan = await c.query('SELECT due_at FROM loans WHERE asset_id = $1 AND returned_at IS NULL', [asset.id]);
  if (loan.rows[0] && new Date(loan.rows[0].due_at) > startsAt) {
    throw new AppError('NOT_AVAILABLE', `El activo está prestado hasta ${new Date(loan.rows[0].due_at).toISOString()}.`);
  }
  const r = (
    await c.query(
      `INSERT INTO reservations (org_id, asset_id, borrower_id, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [ctx.orgId, asset.id, borrower.id, startsAt, endsAt, ctx.userId]
    )
  ).rows[0];
  await addEvent(c, {
    orgId: ctx.orgId,
    assetId: asset.id,
    type: 'RESERVADO',
    actorId: ctx.userId,
    at: clock.now(),
    borrowerId: borrower.id,
    data: { desde: startsAt.toISOString(), hasta: endsAt.toISOString() },
    entityId: r.id,
  });
  return { ...r, asset_name: asset.name, asset_code: asset.code, borrower_name: borrower.full_name, borrower_code: borrower.code };
}

export async function reservationRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/reservations', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const q = z.object({ assetId: z.string().uuid().optional() }).parse(req.query);
    const params: unknown[] = [req.user.orgId, clock.now()];
    let extra = '';
    if (q.assetId) {
      params.push(q.assetId);
      extra = 'AND r.asset_id = $3';
    }
    const { rows } = await db.pool.query(
      `${RES_SELECT} WHERE r.org_id = $1 AND r.status = 'activa' AND r.ends_at > $2 ${extra} ORDER BY r.starts_at LIMIT 500`,
      params
    );
    return { items: rows.map(toReservation) };
  });

  // Lo que ocupa los activos en un rango: reservas (incluidas las ya cumplidas) y préstamos.
  app.get('/calendar', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const q = z
      .object({
        from: z.string().datetime({ offset: true }),
        to: z.string().datetime({ offset: true }),
        assetId: z.string().uuid().optional(),
        categoryId: z.string().uuid().optional(),
      })
      .parse(req.query);
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to <= from || to.getTime() - from.getTime() > 62 * 86_400_000) throw new AppError('BAD_REQUEST', 'El rango debe ser de máximo 62 días.');
    const params = [req.user.orgId, from, to, q.assetId ?? null, q.categoryId ?? null];
    const filter = 'AND ($4 IS NULL OR a.id = $4) AND ($5 IS NULL OR a.category_id = $5)';
    const [res, loans] = await Promise.all([
      db.pool.query(
        `${RES_SELECT} WHERE r.org_id = $1 AND r.status <> 'cancelada' AND r.starts_at < $3 AND r.ends_at > $2 ${filter} ORDER BY r.starts_at LIMIT 2000`,
        params
      ),
      // Un préstamo vencido sigue ocupando el activo hasta que vuelve.
      db.pool.query(
        `${LOAN_SELECT} WHERE l.org_id = $1 AND l.checked_out_at < $3
           AND coalesce(l.returned_at, greatest(l.due_at, $6)) > $2 ${filter} ORDER BY l.checked_out_at LIMIT 2000`,
        [...params, clock.now()]
      ),
    ]);
    return { reservations: res.rows.map(toReservation), loans: loans.rows.map((r) => toLoan(r, clock.now())) };
  });

  app.post('/reservations', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const body = z
      .object({
        assetId: z.string().uuid(),
        borrowerId: z.string().uuid(),
        startsAt: z.string().datetime({ offset: true }),
        endsAt: z.string().datetime({ offset: true }),
      })
      .parse(req.body);
    const row = await db.tx((c) => createReservation(c, ctxOf(req), clock, { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) }));
    reply.code(201);
    return toReservation(row);
  });

  app.post('/reservations/:id/cancel', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rows } = await db.pool.query(
      `UPDATE reservations SET status = 'cancelada' WHERE id = $1 AND org_id = $2 AND status = 'activa' RETURNING *`,
      [id, req.user.orgId]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Reserva no encontrada o ya cerrada.');
    const r = rows[0];
    await emitEvent(db.pool, {
      orgId: req.user.orgId, type: 'reserva.cancelada', entityId: r.id, assetId: r.asset_id, borrowerId: r.borrower_id, actorId: req.user.sub, at: clock.now(),
      data: { desde: new Date(r.starts_at).toISOString(), hasta: new Date(r.ends_at).toISOString() },
    });
    return toReservation(r);
  });
}
