import type { FastifyInstance } from 'fastify';
import type { Client, Queryable } from '../db/db';
import { z } from 'zod';
import { canDecideStep, normalizeCode, resolvePortal, stepLabel, type LoanRequest, type RequestKind, type RequestSource, type UserRole, type WebhookEvent } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, paging, type Ctx } from './context';
import { emitEvent } from './domainEvents';
import { applyApprovalRule, approvalsFor, buildApproval, requestSteps, ruleForAsset } from './approvals';
import { hasFeature } from './entitlements';
import { createIncident } from './incidents';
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
  approval: null,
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
    // Si una regla de aprobación aplica, la solicitud lleva sus niveles
    await applyApprovalRule(db.pool, rows[0].id, clock.now());
    await requestEvent(db.pool, rows[0].id, 'solicitud.creada', n.requestedBy ?? null, clock.now());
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
export async function approvedRequest(
  c: Client,
  ctx: Ctx,
  asset: { id: string; requires_approval: boolean | null; category_id?: string | null; value?: unknown },
  borrowerId: string,
  at: Date,
  /** La sección de solicitudes está en el plan: las reglas de aprobación cuentan. */
  rulesApply = true
) {
  const found = (
    await c.query(
      `SELECT id, ends_at FROM requests WHERE asset_id = $1 AND borrower_id = $2 AND kind = 'prestamo' AND status = 'aprobada'
          AND starts_at <= $3 + INTERVAL 1 HOUR AND ends_at > $3 ORDER BY decided_at DESC LIMIT 1 FOR UPDATE`,
      [asset.id, borrowerId, at]
    )
  ).rows[0] as { id: string; ends_at: Date } | undefined;
  if (!found && asset.requires_approval && !ctx.canApprove) {
    throw new AppError('APPROVAL_REQUIRED', 'Este activo necesita el visto bueno de un administrador antes de entregarse.');
  }
  // Una regla de varios niveles se exige a todos, también a quien administra (salvo el dueño, que responde cualquier nivel)
  if (!found && rulesApply) {
    const rule = await ruleForAsset(c, ctx.orgId, 'prestamo', asset);
    const role = ctx.userId ? (await c.query('SELECT role FROM users WHERE id = $1', [ctx.userId])).rows[0]?.role : null;
    if (rule && role !== 'owner') {
      throw new AppError('APPROVAL_REQUIRED', `Este activo necesita aprobación en ${rule.steps.length} nivel(es) (regla «${rule.name}»). Crea la solicitud y entrégalo cuando esté aprobada.`);
    }
  }
  return found ?? null;
}

const KIND_EVENT: Record<string, string> = { prestamo: 'Préstamo', renovacion: 'Renovación', dano: 'Reporte de daño' };
/** Evento de dominio de una solicitud, con lo que se pidió. */
async function requestEvent(q: Queryable, id: string, type: WebhookEvent, actorId: string | null, at: Date, extra: Record<string, unknown> = {}) {
  const r = (await q.query('SELECT org_id, kind, source, asset_id, borrower_id, loan_id, starts_at, ends_at FROM requests WHERE id = $1', [id])).rows[0];
  await emitEvent(q, {
    orgId: r.org_id, type, entityId: id, assetId: r.asset_id, borrowerId: r.borrower_id, loanId: r.loan_id, actorId, at,
    data: { tipo: KIND_EVENT[r.kind] ?? r.kind, origen: r.source, desde: iso(r.starts_at), hasta: iso(r.ends_at), ...extra },
  });
}

/** Agrega a cada solicitud sus niveles de aprobación, vistos por quien consulta. */
export async function withApprovals(db: Db, rows: any[], user: { sub: string; role: UserRole }, now: Date): Promise<LoanRequest[]> {
  const decided = await approvalsFor(db.pool, rows.filter((r) => r.approval_steps).map((r) => r.id));
  return rows.map((r) => ({ ...toRequest(r), approval: buildApproval(r, decided.get(r.id) ?? [], { id: user.sub, role: user.role }, now) }));
}

const byId = async (db: Db, id: string) => toRequest((await db.pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [id])).rows[0]);

/** Responder solicitudes, sea una persona o la regla automática del portal. */
export function createDecisions(db: Db, clock: Clock, notifier: Notifier) {
  const load = async (c: Client, orgId: string, id: string) => {
    const r = (await c.query('SELECT * FROM requests WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, orgId])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Solicitud no encontrada.');
    if (r.status !== 'pendiente') throw new AppError('CONFLICT', 'Esta solicitud ya fue respondida.');
    return r;
  };
  const close = (c: Client, id: string, status: string, ctx: Ctx, note: string | null) =>
    c.query('UPDATE requests SET status = $2, decided_by = $3, decided_at = $4, decision_note = $5 WHERE id = $1', [id, status, ctx.userId, clock.now(), note]);

  /**
   * Con niveles, responde quien le toca al nivel que espera (o el dueño); sin niveles, quien administra.
   * Devuelve los niveles, o null si la solicitud no tiene.
   */
  async function authorize(c: Client, ctx: Ctx, r: any) {
    const steps = requestSteps(r);
    if (!ctx.userId) {
      if (steps) throw new AppError('FORBIDDEN', 'Esta solicitud necesita el visto bueno de una persona.');
      return null;
    }
    const role = (await c.query('SELECT role FROM users WHERE id = $1', [ctx.userId])).rows[0]?.role as UserRole | undefined;
    if (!role || !canDecideStep(steps ? steps[r.approval_level - 1] : undefined, { id: ctx.userId, role })) {
      throw new AppError('FORBIDDEN', steps ? `Este nivel lo responde ${stepLabel(steps[r.approval_level - 1])}.` : 'Las responde un administrador de la organización.');
    }
    return steps;
  }
  const record = (c: Client, ctx: Ctx, r: any, decision: 'aprobada' | 'rechazada', note: string | null) =>
    c.query('INSERT INTO request_approvals (org_id, request_id, level, decision, decided_by, note, at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      ctx.orgId, r.id, r.approval_level, decision, ctx.userId, note, clock.now(),
    ]);

  async function approve(ctx: Ctx, id: string, note: string | null): Promise<LoanRequest> {
    const advanced = await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id);
      const steps = await authorize(c, ctx, r);
      if (steps) {
        await record(c, ctx, r, 'aprobada', note);
        // Falta otro nivel: sigue pendiente y espera al siguiente
        if (r.approval_level < steps.length) {
          await c.query('UPDATE requests SET approval_level = approval_level + 1, level_since = $2, escalated_at = NULL WHERE id = $1', [id, clock.now()]);
          await requestEvent(c, id, 'solicitud.nivel_aprobado', ctx.userId, clock.now(), { nivel: r.approval_level, niveles: steps.length });
          return true;
        }
      }
      if (r.kind === 'prestamo') {
        if (new Date(r.ends_at) <= clock.now()) throw new AppError('CONFLICT', 'La fecha pedida ya pasó. Recházala y pide que la hagan de nuevo.');
        // Lo pedido desde el portal queda reservado; en el mostrador o el kiosco la persona está ahí y se entrega enseguida.
        if (r.source === 'portal') {
          const booking = await createReservation(c, ctx, clock, { assetId: r.asset_id, borrowerId: r.borrower_id, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at) });
          await c.query('UPDATE requests SET reservation_id = $2 WHERE id = $1', [id, booking.id]);
        }
      } else if (r.kind === 'renovacion') {
        await renewLoan(c, ctx, clock, r.loan_id, new Date(r.ends_at));
      } else if (r.kind === 'dano' && (await hasFeature(c, ctx.orgId, 'incidencias', clock.now()))) {
        // Aceptar un reporte de daño lo vuelve incidencia, con lo que contó la persona y sus fotos
        const asset = (await c.query('SELECT name FROM assets WHERE id = $1', [r.asset_id])).rows[0];
        await createIncident(c, ctx, clock.now(), {
          assetId: r.asset_id,
          kind: 'dano',
          title: `Reporte de daño: ${asset.name}`,
          description: [r.note, note ? `Al aprobar: ${note}` : null].filter(Boolean).join('\n') || null,
          photos: r.photos ?? [],
          loanId: r.loan_id,
          borrowerId: r.borrower_id,
          requestId: r.id,
        });
      }
      await close(c, id, 'aprobada', ctx, note);
      await requestEvent(c, id, 'solicitud.aprobada', ctx.userId, clock.now());
      return false;
    });
    const r = await byId(db, id);
    if (!advanced) await notifier.requestDecided(id);
    return r;
  }

  async function reject(ctx: Ctx, id: string, note: string | null): Promise<LoanRequest> {
    await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id);
      if (await authorize(c, ctx, r)) await record(c, ctx, r, 'rechazada', note);
      await close(c, id, 'rechazada', ctx, note);
      await requestEvent(c, id, 'solicitud.rechazada', ctx.userId, clock.now());
    });
    await notifier.requestDecided(id);
    return byId(db, id);
  }

  /** Aprueba en el acto si la organización lo permite; si choca con algo, queda para que la mire una persona. */
  async function auto(r: LoanRequest, allowed: boolean): Promise<LoanRequest> {
    const o = (await db.pool.query('SELECT r.org_id, r.approval_level, o.portal FROM requests r JOIN organizations o ON o.id = r.org_id WHERE r.id = $1', [r.id])).rows[0];
    // Lo que tiene niveles de aprobación siempre lo responde una persona
    if (!allowed || !resolvePortal(o.portal).autoApprove || Number(o.approval_level) > 0) return r;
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
  /** Una solicitud con sus niveles, vista por quien pregunta. */
  const one = async (r: LoanRequest, user: { sub: string; role: UserRole }) => {
    const row = (await db.pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [r.id])).rows[0];
    return (await withApprovals(db, [row], user, clock.now()))[0];
  };
  app.get('/requests', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const q = paging.extend({ status: z.enum(['pendiente', 'todas']).default('pendiente') }).parse(req.query);
    const where = `r.org_id = $1 ${q.status === 'pendiente' ? "AND r.status = 'pendiente'" : ''}`;
    const total = (await db.pool.query(`SELECT count(*) n FROM requests r WHERE ${where}`, [req.user.orgId])).rows[0].n;
    const { rows } = await db.pool.query(
      `${REQUEST_SELECT} WHERE ${where} ORDER BY r.created_at ${q.status === 'pendiente' ? 'ASC' : 'DESC'} LIMIT $2 OFFSET $3`,
      [req.user.orgId, q.pageSize, (q.page - 1) * q.pageSize]
    );
    return { items: await withApprovals(db, rows, req.user, clock.now()), total, page: q.page, pageSize: q.pageSize };
  });

  app.get('/requests/pending-count', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { rows } = await db.pool.query(`SELECT count(*) AS pending FROM requests WHERE org_id = $1 AND status = 'pendiente'`, [req.user.orgId]);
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
    const created = await createRequest(db, clock, {
      orgId: ctx.orgId, kind: 'prestamo', source: 'mostrador', assetId: asset.id, borrowerId: borrower.id, startsAt: now, endsAt, note: body.note, requestedBy: ctx.userId,
    });
    reply.code(201);
    return one(created, req.user);
  });

  const decision = z.object({ note: optText(500) });
  // Quién responde lo decide cada solicitud (sus niveles); sin niveles, quien administra
  app.post('/requests/:id/approve', { preHandler: app.requireAuth(ROLES.operate) }, async (req) =>
    one(await decisions.approve(ctxOf(req), idParam.parse(req.params).id, decision.parse(req.body ?? {}).note), req.user)
  );
  app.post('/requests/:id/reject', { preHandler: app.requireAuth(ROLES.operate) }, async (req) =>
    one(await decisions.reject(ctxOf(req), idParam.parse(req.params).id, decision.parse(req.body ?? {}).note), req.user)
  );
}
