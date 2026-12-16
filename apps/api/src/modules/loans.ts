import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { lateBlockDays, normalizeCode, resolvePolicy, type Loan, type Sanction, type SyncResult } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, paging, type Ctx } from './context';
import { addEvent } from './events';
import { LOAN_SELECT, toLoan, toSanction } from './mappers';

const CONDITION = z.enum(['bueno', 'regular', 'danado']);
// Fotos como data URL de imagen (JPEG/PNG/WebP), comprimidas en el navegador. Máximo ~400 KB cada una.
const PHOTO = z
  .string()
  .max(560_000, 'Foto demasiado grande')
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Formato de foto inválido');

const checkoutBody = z.object({
  assetCode: z.string().trim().min(1).max(64),
  borrowerCode: z.string().trim().min(1).max(64),
  dueAt: z.string().datetime({ offset: true }).optional(),
  condition: CONDITION.optional(),
  notes: optText(1000),
  photos: z.array(PHOTO).max(4).default([]),
  clientId: z.string().trim().min(8).max(64).optional(),
  occurredAt: z.string().datetime({ offset: true }).optional(),
});
const returnBody = checkoutBody.omit({ borrowerCode: true, dueAt: true });

export type CheckoutInput = z.infer<typeof checkoutBody>;
export type ReturnInput = z.infer<typeof returnBody>;

const MAX_OFFLINE_AGE_MS = 7 * 86_400_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export function createLoanService(db: Db, clock: Clock) {
  /** Hora real de la operación: la del dispositivo si se hizo sin internet (con límites), o la del servidor. */
  function operationTime(occurredAt: string | undefined): { at: Date; offline: boolean } {
    const now = clock.now();
    if (!occurredAt) return { at: now, offline: false };
    const at = new Date(occurredAt);
    if (at.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) throw new AppError('BAD_REQUEST', 'La fecha de la operación está en el futuro.');
    if (now.getTime() - at.getTime() > MAX_OFFLINE_AGE_MS) {
      throw new AppError('BAD_REQUEST', 'La operación sin conexión tiene más de 7 días; regístrala manualmente.');
    }
    return { at: at > now ? now : at, offline: true };
  }

  async function loanById(q: pg.PoolClient | pg.Pool, id: string, withPhotos = false): Promise<Loan> {
    const sql = withPhotos
      ? LOAN_SELECT.replace('l.recorded_offline,', 'l.recorded_offline, l.photos_out, l.photos_in,')
      : LOAN_SELECT;
    const { rows } = await q.query(`${sql} WHERE l.id = $1`, [id]);
    return toLoan(rows[0], clock.now());
  }

  async function checkout(ctx: Ctx, input: CheckoutInput): Promise<Loan> {
    try {
      return await db.tx(async (c) => {
        if (input.clientId) {
          const prev = await c.query('SELECT id FROM loans WHERE org_id = $1 AND client_id_out = $2', [ctx.orgId, input.clientId]);
          if (prev.rows[0]) return loanById(c, prev.rows[0].id); // reintento de sincronización: misma respuesta
        }
        const { at, offline } = operationTime(input.occurredAt);
        const org = (await c.query('SELECT policy FROM organizations WHERE id = $1', [ctx.orgId])).rows[0];
        const policy = resolvePolicy(org.policy);

        const asset = (
          await c.query(
            `SELECT a.*, c.default_loan_hours, c.requires_photos FROM assets a
               LEFT JOIN asset_categories c ON c.id = a.category_id
              WHERE a.org_id = $1 AND a.code = $2 FOR UPDATE OF a`,
            [ctx.orgId, normalizeCode(input.assetCode)]
          )
        ).rows[0];
        if (!asset) throw new AppError('NOT_FOUND', `No existe un activo con el código ${input.assetCode}.`);
        if (asset.status === 'baja') throw new AppError('NOT_AVAILABLE', 'El activo está dado de baja.');
        if (asset.status === 'mantenimiento') throw new AppError('NOT_AVAILABLE', 'El activo está en mantenimiento.');
        if (asset.status === 'prestado') {
          const who = await c.query(
            `SELECT b.full_name FROM loans l JOIN borrowers b ON b.id = l.borrower_id WHERE l.asset_id = $1 AND l.returned_at IS NULL`,
            [asset.id]
          );
          throw new AppError('NOT_AVAILABLE', `El activo ya está prestado a ${who.rows[0]?.full_name ?? 'otra persona'}.`);
        }

        // Bloquear la fila del prestatario serializa sus préstamos simultáneos (para el tope de préstamos abiertos).
        const borrower = (
          await c.query('SELECT * FROM borrowers WHERE org_id = $1 AND code = $2 FOR UPDATE', [ctx.orgId, normalizeCode(input.borrowerCode)])
        ).rows[0];
        if (!borrower) throw new AppError('NOT_FOUND', `No existe una persona con el código ${input.borrowerCode}.`);
        if (!borrower.is_active) throw new AppError('BORROWER_BLOCKED', `${borrower.full_name} está inactivo.`);

        const block = (
          await c.query(
            `SELECT max(coalesce(ends_at, 'infinity'::timestamptz)) AS until, string_agg(reason, '; ') AS reasons FROM sanctions
              WHERE borrower_id = $1 AND kind = 'bloqueo' AND lifted_at IS NULL AND starts_at <= $2 AND (ends_at IS NULL OR ends_at > $2)`,
            [borrower.id, at]
          )
        ).rows[0];
        if (block.until) {
          const until = block.until === Infinity ? 'indefinido' : new Date(block.until).toISOString();
          throw new AppError('BORROWER_BLOCKED', `${borrower.full_name} está bloqueado (${block.reasons}).`, { blockedUntil: until });
        }

        const open = (await c.query('SELECT count(*)::int n FROM loans WHERE borrower_id = $1 AND returned_at IS NULL', [borrower.id])).rows[0].n;
        if (open >= policy.maxOpenLoansPerBorrower) {
          throw new AppError('LOAN_LIMIT', `${borrower.full_name} ya tiene ${open} préstamo(s) abiertos (máximo ${policy.maxOpenLoansPerBorrower}).`);
        }

        const dueAt = input.dueAt ? new Date(input.dueAt) : new Date(at.getTime() + (asset.default_loan_hours ?? 24) * 3_600_000);
        if (dueAt <= at) throw new AppError('BAD_REQUEST', 'La fecha de devolución debe ser posterior al préstamo.');
        if (asset.requires_photos && input.photos.length === 0) {
          throw new AppError('BAD_REQUEST', 'Esta categoría exige al menos una foto del estado al entregar.');
        }

        // Reservas que se cruzan con el préstamo
        const resv = (
          await c.query(
            `SELECT r.id, r.borrower_id, r.starts_at, b.full_name FROM reservations r JOIN borrowers b ON b.id = r.borrower_id
              WHERE r.asset_id = $1 AND r.status = 'activa' AND r.starts_at < $3 AND r.ends_at > $2
              ORDER BY r.starts_at`,
            [asset.id, at, dueAt]
          )
        ).rows;
        const foreign = resv.find((r) => r.borrower_id !== borrower.id);
        if (foreign) {
          throw new AppError('RESERVED', `El activo está reservado para ${foreign.full_name} desde ${new Date(foreign.starts_at).toISOString()}.`);
        }
        for (const r of resv) await c.query(`UPDATE reservations SET status = 'cumplida' WHERE id = $1`, [r.id]);

        const condition = input.condition ?? asset.condition;
        const loan = (
          await c.query(
            `INSERT INTO loans (org_id, asset_id, borrower_id, checked_out_at, due_at, checked_out_by, condition_out,
                                photos_out, notes_out, client_id_out, recorded_offline)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
            [ctx.orgId, asset.id, borrower.id, at, dueAt, ctx.userId, condition, input.photos, input.notes, input.clientId ?? null, offline]
          )
        ).rows[0];
        await c.query(`UPDATE assets SET status = 'prestado', condition = $2, updated_at = now() WHERE id = $1`, [asset.id, condition]);
        await addEvent(c, {
          orgId: ctx.orgId,
          assetId: asset.id,
          type: 'PRESTADO',
          actorId: ctx.userId,
          borrowerId: borrower.id,
          loanId: loan.id,
          at,
          data: { vence: dueAt.toISOString(), estado: condition, sinConexion: offline },
        });
        return loanById(c, loan.id);
      });
    } catch (e) {
      // Dos escaneos simultáneos del mismo activo: el índice único deja pasar solo uno.
      if (isUniqueViolation(e, 'uq_loans_open_asset')) throw new AppError('NOT_AVAILABLE', 'El activo acaba de ser prestado.');
      if (isUniqueViolation(e, 'uq_loans_client_out') && input.clientId) {
        const prev = await db.pool.query('SELECT id FROM loans WHERE org_id = $1 AND client_id_out = $2', [ctx.orgId, input.clientId]);
        return loanById(db.pool, prev.rows[0].id);
      }
      throw e;
    }
  }

  async function giveBack(
    ctx: Ctx,
    input: ReturnInput
  ): Promise<{ loan: Loan; sanction: Sanction | null; sentToMaintenance: boolean }> {
    return db.tx(async (c) => {
      if (input.clientId) {
        const prev = await c.query('SELECT id FROM loans WHERE org_id = $1 AND client_id_in = $2', [ctx.orgId, input.clientId]);
        if (prev.rows[0]) {
          const s = await c.query('SELECT * FROM sanctions WHERE loan_id = $1', [prev.rows[0].id]);
          return { loan: await loanById(c, prev.rows[0].id), sanction: s.rows[0] ? toSanction(s.rows[0]) : null, sentToMaintenance: false };
        }
      }
      const { at: rawAt, offline } = operationTime(input.occurredAt);
      const policy = resolvePolicy((await c.query('SELECT policy FROM organizations WHERE id = $1', [ctx.orgId])).rows[0].policy);

      const asset = (
        await c.query('SELECT * FROM assets WHERE org_id = $1 AND code = $2 FOR UPDATE', [ctx.orgId, normalizeCode(input.assetCode)])
      ).rows[0];
      if (!asset) throw new AppError('NOT_FOUND', `No existe un activo con el código ${input.assetCode}.`);
      const loan = (await c.query('SELECT * FROM loans WHERE asset_id = $1 AND returned_at IS NULL FOR UPDATE', [asset.id])).rows[0];
      if (!loan) throw new AppError('CONFLICT', 'Este activo no tiene un préstamo abierto.');

      // Si el reloj del dispositivo quedó antes del préstamo, se toma la hora del préstamo.
      const at = rawAt < loan.checked_out_at ? new Date(loan.checked_out_at) : rawAt;
      const condition = input.condition ?? loan.condition_out;
      await c.query(
        `UPDATE loans SET returned_at = $2, returned_to = $3, condition_in = $4, photos_in = $5, notes_in = $6,
                          client_id_in = $7, recorded_offline = recorded_offline OR $8
          WHERE id = $1`,
        [loan.id, at, ctx.userId, condition, input.photos, input.notes, input.clientId ?? null, offline]
      );

      const sentToMaintenance = condition === 'danado' && policy.damagedGoesToMaintenance;
      await c.query(`UPDATE assets SET status = $2, condition = $3, updated_at = now() WHERE id = $1`, [
        asset.id,
        sentToMaintenance ? 'mantenimiento' : 'disponible',
        condition,
      ]);
      await addEvent(c, {
        orgId: ctx.orgId,
        assetId: asset.id,
        type: 'DEVUELTO',
        actorId: ctx.userId,
        borrowerId: loan.borrower_id,
        loanId: loan.id,
        at,
        data: { estado: condition, sinConexion: offline },
      });
      if (sentToMaintenance) {
        await c.query('INSERT INTO maintenance (org_id, asset_id, reason, opened_by, opened_at) VALUES ($1,$2,$3,$4,$5)', [
          ctx.orgId, asset.id, 'Devuelto dañado' + (input.notes ? `: ${input.notes}` : ''), ctx.userId, at,
        ]);
        await addEvent(c, { orgId: ctx.orgId, assetId: asset.id, type: 'MANTENIMIENTO_INICIO', actorId: ctx.userId, at, data: { motivo: 'Devuelto dañado' } });
      }

      let sanction: Sanction | null = null;
      const days = lateBlockDays(new Date(loan.due_at), at, policy);
      if (days > 0) {
        const s = (
          await c.query(
            `INSERT INTO sanctions (org_id, borrower_id, loan_id, kind, reason, starts_at, ends_at, created_by)
             VALUES ($1,$2,$3,'bloqueo',$4,$5,$6,$7) RETURNING *`,
            [ctx.orgId, loan.borrower_id, loan.id, `Devolución con retraso de ${asset.name} (${asset.code})`, at, new Date(at.getTime() + days * 86_400_000), ctx.userId]
          )
        ).rows[0];
        sanction = toSanction(s);
      }
      return { loan: await loanById(c, loan.id), sanction, sentToMaintenance };
    });
  }

  return {
    checkout,
    giveBack,
    loanById,
    /** Procesa la cola del escáner sin conexión, en orden cronológico; cada operación es independiente. */
    async sync(ctx: Ctx, ops: Array<Record<string, unknown>>): Promise<SyncResult[]> {
      const sorted = [...ops].sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)));
      const results: SyncResult[] = [];
      for (const op of sorted) {
        const clientId = String(op.clientId ?? '');
        try {
          if (op.type === 'checkout') {
            const loan = await checkout(ctx, checkoutBody.parse(op));
            results.push({ clientId, ok: true, loanId: loan.id });
          } else if (op.type === 'return') {
            const r = await giveBack(ctx, returnBody.parse(op));
            results.push({ clientId, ok: true, loanId: r.loan.id });
          } else {
            results.push({ clientId, ok: false, error: 'BAD_REQUEST', message: 'Tipo de operación desconocido.' });
          }
        } catch (e) {
          const err = e instanceof AppError ? e : e instanceof z.ZodError ? new AppError('BAD_REQUEST', 'Datos inválidos.') : null;
          if (!err) throw e;
          results.push({ clientId, ok: false, error: err.code, message: err.message });
        }
      }
      return results;
    },
  };
}

export type LoanService = ReturnType<typeof createLoanService>;

export async function loanRoutes(app: FastifyInstance, { db, loans, clock }: { db: Db; loans: LoanService; clock: Clock }) {
  const scanLimit = { preHandler: app.requireAuth(ROLES.operate), bodyLimit: 3 * 1024 * 1024 };

  app.post('/loans/checkout', scanLimit, async (req, reply) => {
    const loan = await loans.checkout(ctxOf(req), checkoutBody.parse(req.body));
    reply.code(201);
    return loan;
  });

  app.post('/loans/return', scanLimit, async (req) => loans.giveBack(ctxOf(req), returnBody.parse(req.body)));

  app.post('/loans/sync', { preHandler: app.requireAuth(ROLES.operate), bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    const { operations } = z
      .object({ operations: z.array(z.object({ type: z.string(), clientId: z.string(), occurredAt: z.string() }).passthrough()).max(200) })
      .parse(req.body);
    return { results: await loans.sync(ctxOf(req), operations) };
  });

  app.get('/loans', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const q = paging.extend({ status: z.enum(['open', 'overdue', 'closed', 'all']).default('open') }).parse(req.query);
    const where = ['l.org_id = $1'];
    if (q.status === 'open') where.push('l.returned_at IS NULL');
    if (q.status === 'overdue') where.push('l.returned_at IS NULL AND l.due_at < $2');
    if (q.status === 'closed') where.push('l.returned_at IS NOT NULL');
    const params: unknown[] = [req.user.orgId];
    if (q.status === 'overdue') params.push(clock.now());
    const w = where.join(' AND ');
    const total = (await db.pool.query(`SELECT count(*)::int n FROM loans l WHERE ${w}`, params)).rows[0].n;
    params.push(q.pageSize, (q.page - 1) * q.pageSize);
    const order = q.status === 'closed' || q.status === 'all' ? 'l.checked_out_at DESC' : 'l.due_at ASC';
    const { rows } = await db.pool.query(`${LOAN_SELECT} WHERE ${w} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    return { items: rows.map((r) => toLoan(r, clock.now())), total, page: q.page, pageSize: q.pageSize };
  });

  app.get('/loans/:id', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const own = await db.pool.query('SELECT 1 FROM loans WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!own.rowCount) throw new AppError('NOT_FOUND', 'Préstamo no encontrado.');
    return loans.loanById(db.pool, id, true);
  });
}
