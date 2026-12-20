import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { normalizeCode, resolvePortal, type LoanRequest, type RequestKind, type RequestSource } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, paging, type Ctx } from './context';
import type { Notifier } from './notifications';
import { renewLoan } from './renewals';
import { createReservation } from './reservations';

const iso = (v: Date | null) => (v ? new Date(v).toISOString() : null);
export const REQUEST_SELECT = `
  SELECT r.*, a.code AS asset_code, a.name AS asset_name, b.code AS borrower_code, b.full_name AS borrower_name,
         u.name AS requested_by_name, d.name AS decided_by_name
    FROM requests r JOIN assets a ON a.id = r.asset_id JOIN borrowers b ON b.id = r.borrower_id
    LEFT JOIN users u ON u.id = r.requested_by LEFT JOIN users d ON d.id = r.decided_by`;

export const toRequest = (r: any): LoanRequest => ({
  id: r.id,
  kind: r.kind,
  source: r.source,
  status: r.status,
  assetId: r.asset_id,
  assetCode: r.asset_code,
  assetName: r.asset_name,
  borrowerId: r.borrower_id,
  borrowerCode: r.borrower_code,
  borrowerName: r.borrower_name,
  loanId: r.loan_id,
  startsAt: iso(r.starts_at),
  endsAt: iso(r.ends_at),
  note: r.note,
  photos: r.photos,
  requestedByName: r.requested_by_name,
  decidedByName: r.decided_by_name,
  decidedAt: iso(r.decided_at),
  decisionNote: r.decision_note,
  createdAt: iso(r.created_at)!,
});

export interface NewRequest {
  orgId: string;
  kind: RequestKind;
  source: RequestSource;
  assetId: string;
  borrowerId: string;
  loanId?: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
  note?: string | null;
  photos?: string[];
  requestedBy?: string | null;
}

export async function createRequest(db: Db, clock: Clock, n: NewRequest): Promise<LoanRequest> {
  try {
    const { rows } = await db.pool.query(
      `INSERT INTO requests (org_id, kind, source, asset_id, borrower_id, loan_id, starts_at, ends_at, note, photos, requested_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [n.orgId, n.kind, n.source, n.assetId, n.borrowerId, n.loanId ?? null, n.startsAt ?? null, n.endsAt ?? null, n.note ?? null, n.photos ?? [], n.requestedBy ?? null, clock.now()]
    );
    return toRequest((await db.pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [rows[0].id])).rows[0]);
  } catch (e) {
    if (isUniqueViolation(e, 'uq_requests_pending')) throw new AppError('CONFLICT', 'Ya hay una solicitud igual esperando respuesta.');
    throw e;
  }
}

/**
 * Exige un visto bueno vigente para entregar un activo de una categoría con aprobación.
 * Quien administra no lo necesita: es quien aprueba. Devuelve la solicitud para marcarla como entregada.
 */
export async function approvedRequest(c: pg.PoolClient, ctx: Ctx, asset: { id: string; requires_approval: boolean | null }, borrowerId: string, at: Date) {
  const found = (
    await c.query(
      `SELECT id, ends_at FROM requests WHERE asset_id = $1 AND borrower_id = $2 AND kind = 'prestamo' AND status = 'aprobada'
          AND starts_at <= $3::timestamptz + interval '1 hour' AND ends_at > $3 ORDER BY decided_at DESC LIMIT 1 FOR UPDATE`,
      [asset.id, borrowerId, at]
    )
  ).rows[0] as { id: string; ends_at: Date } | undefined;
  if (!found && asset.requires_approval && !ctx.canApprove) {
    throw new AppError('APPROVAL_REQUIRED', 'Este activo necesita el visto bueno de un administrador antes de entregarse.');
  }
  return found ?? null;
}

const byId = async (db: Db, id: string) => toRequest((await db.pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [id])).rows[0]);

/** Responder solicitudes, sea una persona o la regla automática del portal. */
export function createDecisions(db: Db, clock: Clock, notifier: Notifier) {
  const load = async (c: pg.PoolClient, orgId: string, id: string) => {
    const r = (await c.query('SELECT * FROM requests WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, orgId])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Solicitud no encontrada.');
    if (r.status !== 'pendiente') throw new AppError('CONFLICT', 'Esta solicitud ya fue respondida.');
    return r;
  };
  const close = (c: pg.PoolClient, id: string, status: string, ctx: Ctx, note: string | null) =>
    c.query('UPDATE requests SET status = $2, decided_by = $3, decided_at = $4, decision_note = $5 WHERE id = $1', [id, status, ctx.userId, clock.now(), note]);

  async function approve(ctx: Ctx, id: string, note: string | null): Promise<LoanRequest> {
    await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id);
      if (r.kind === 'prestamo') {
        if (new Date(r.ends_at) <= clock.now()) throw new AppError('CONFLICT', 'La fecha pedida ya pasó. Recházala y pide que la hagan de nuevo.');
        // Lo pedido desde el portal queda reservado; en el mostrador o el kiosco la persona está ahí y se entrega enseguida.
        if (r.source === 'portal') {
          const booking = await createReservation(c, ctx, clock, { assetId: r.asset_id, borrowerId: r.borrower_id, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at) });
          await c.query('UPDATE requests SET reservation_id = $2 WHERE id = $1', [id, booking.id]);
        }
      } else if (r.kind === 'renovacion') {
        await renewLoan(c, ctx, clock, r.loan_id, new Date(r.ends_at));
      }
      await close(c, id, 'aprobada', ctx, note);
    });
    const r = await byId(db, id);
    await notifier.requestDecided(id);
    return r;
  }

  async function reject(ctx: Ctx, id: string, note: string | null): Promise<LoanRequest> {
    await db.tx(async (c) => {
      await load(c, ctx.orgId, id);
      await close(c, id, 'rechazada', ctx, note);
    });
    await notifier.requestDecided(id);
    return byId(db, id);
  }

  /** Aprueba en el acto si la organización lo permite; si choca con algo, queda para que la mire una persona. */
  async function auto(r: LoanRequest, allowed: boolean): Promise<LoanRequest> {
    const o = (await db.pool.query('SELECT r.org_id, o.portal FROM requests r JOIN organizations o ON o.id = r.org_id WHERE r.id = $1', [r.id])).rows[0];
    if (!allowed || !resolvePortal(o.portal).autoApprove) return r;
    try {
      return await approve({ orgId: o.org_id, userId: null, canApprove: false }, r.id, null);
    } catch (e) {
      if (e instanceof AppError) return r;
      throw e;
    }
  }
  return { approve, reject, auto };
}
export type Decisions = ReturnType<typeof createDecisions>;

export async function requestRoutes(app: FastifyInstance, { db, clock, decisions }: { db: Db; clock: Clock; decisions: Decisions }) {
  app.get('/requests', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const q = paging.extend({ status: z.enum(['pendiente', 'todas']).default('pendiente') }).parse(req.query);
    const where = `r.org_id = $1 ${q.status === 'pendiente' ? "AND r.status = 'pendiente'" : ''}`;
    const total = (await db.pool.query(`SELECT count(*)::int n FROM requests r WHERE ${where}`, [req.user.orgId])).rows[0].n;
    const { rows } = await db.pool.query(
      `${REQUEST_SELECT} WHERE ${where} ORDER BY r.created_at ${q.status === 'pendiente' ? 'ASC' : 'DESC'} LIMIT $2 OFFSET $3`,
      [req.user.orgId, q.pageSize, (q.page - 1) * q.pageSize]
    );
    return { items: rows.map(toRequest), total, page: q.page, pageSize: q.pageSize };
  });

  app.get('/requests/pending-count', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { rows } = await db.pool.query(`SELECT count(*)::int AS pending FROM requests WHERE org_id = $1 AND status = 'pendiente'`, [req.user.orgId]);
    return rows[0];
  });

  // Desde el mostrador: alguien está esperando un activo que necesita visto bueno.
  app.post('/requests', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const body = z
      .object({ assetCode: z.string().trim().min(1).max(64), borrowerCode: z.string().trim().min(1).max(64), endsAt: z.string().datetime({ offset: true }).optional(), note: optText(1000) })
      .parse(req.body);
    const ctx = ctxOf(req);
    const now = clock.now();
    const asset = (
      await db.pool.query(
        'SELECT a.id, a.status, c.default_loan_hours FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id WHERE a.org_id = $1 AND a.code = $2',
        [ctx.orgId, normalizeCode(body.assetCode)]
      )
    ).rows[0];
    if (!asset || asset.status === 'baja') throw new AppError('NOT_FOUND', 'Activo no encontrado.');
    const code = normalizeCode(body.borrowerCode);
    const borrower = (
      await db.pool.query('SELECT id FROM borrowers WHERE org_id = $1 AND is_active AND (code = $2 OR card_code = $2) ORDER BY (code = $2) DESC LIMIT 1', [ctx.orgId, code])
    ).rows[0];
    if (!borrower) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    const endsAt = body.endsAt ? new Date(body.endsAt) : new Date(now.getTime() + (asset.default_loan_hours ?? 24) * 3_600_000);
    if (endsAt <= now) throw new AppError('BAD_REQUEST', 'La fecha de devolución debe ser futura.');
    reply.code(201);
    return createRequest(db, clock, {
      orgId: ctx.orgId, kind: 'prestamo', source: 'mostrador', assetId: asset.id, borrowerId: borrower.id, startsAt: now, endsAt, note: body.note, requestedBy: ctx.userId,
    });
  });

  const decision = z.object({ note: optText(500) });
  app.post('/requests/:id/approve', { preHandler: app.requireAuth(ROLES.manage) }, async (req) =>
    decisions.approve(ctxOf(req), idParam.parse(req.params).id, decision.parse(req.body ?? {}).note)
  );
  app.post('/requests/:id/reject', { preHandler: app.requireAuth(ROLES.manage) }, async (req) =>
    decisions.reject(ctxOf(req), idParam.parse(req.params).id, decision.parse(req.body ?? {}).note)
  );
}
