import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam } from './context';
import { addEvent } from './events';
import { toReservation } from './mappers';

const RES_SELECT = `SELECT r.*, a.name AS asset_name, b.full_name AS borrower_name
  FROM reservations r JOIN assets a ON a.id = r.asset_id JOIN borrowers b ON b.id = r.borrower_id`;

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

  app.post('/reservations', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const body = z
      .object({
        assetId: z.string().uuid(),
        borrowerId: z.string().uuid(),
        startsAt: z.string().datetime({ offset: true }),
        endsAt: z.string().datetime({ offset: true }),
      })
      .parse(req.body);
    const ctx = ctxOf(req);
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) throw new AppError('BAD_REQUEST', 'La reserva debe terminar después de empezar.');
    if (endsAt <= clock.now()) throw new AppError('BAD_REQUEST', 'La reserva ya habría terminado.');

    const row = await db.tx(async (c) => {
      // Bloquear el activo evita que dos reservas que se cruzan entren al mismo tiempo.
      const asset = (await c.query('SELECT * FROM assets WHERE id = $1 AND org_id = $2 FOR UPDATE', [body.assetId, ctx.orgId])).rows[0];
      if (!asset) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      if (asset.status === 'baja') throw new AppError('NOT_AVAILABLE', 'El activo está dado de baja.');
      const borrower = (await c.query('SELECT * FROM borrowers WHERE id = $1 AND org_id = $2', [body.borrowerId, ctx.orgId])).rows[0];
      if (!borrower) throw new AppError('NOT_FOUND', 'Persona no encontrada.');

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
      });
      return { ...r, asset_name: asset.name, borrower_name: borrower.full_name };
    });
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
    return toReservation(rows[0]);
  });
}
