import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizeCode, type ImportResult } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { isUniqueViolation } from '../db/db';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, optText, paging } from './context';
import { emitEvent } from './domainEvents';
import { rowError, runImport } from './imports';
import { LOAN_SELECT, toBorrower, toLoan, toSanction } from './mappers';

const borrowerBody = z.object({
  code: z.string().trim().min(1).max(64),
  fullName: z.string().trim().min(2).max(150),
  email: z
    .string()
    .trim()
    .email()
    .max(200)
    .nullish()
    .or(z.literal('').transform(() => null)),
  phone: optText(40),
  groupName: optText(120),
  cardCode: optText(64),
  notes: optText(1000),
});

/** Un mismo número no puede llevar a dos personas, sea como código o como carnet. */
async function assertCodesFree(db: Db, orgId: string, codes: string[], exceptId: string | null = null) {
  const { rows } = await db.pool.query(
    'SELECT full_name, code FROM borrowers WHERE org_id = $1 AND (code = ANY($2) OR card_code = ANY($2)) AND ($3 IS NULL OR id <> $3) LIMIT 1',
    [orgId, codes, exceptId]
  );
  if (rows[0]) throw new AppError('CONFLICT', `Ese código o carnet ya es de ${rows[0].full_name} (${rows[0].code}).`);
}

/** Fin del bloqueo vigente más largo y préstamos abiertos, calculados en la consulta. */
export const BORROWER_SELECT = `
  SELECT b.*,
         (SELECT max(coalesce(s.ends_at, '9999-12-31 23:59:59')) FROM sanctions s
           WHERE s.borrower_id = b.id AND s.kind = 'bloqueo' AND s.lifted_at IS NULL
             AND s.starts_at <= now(3) AND (s.ends_at IS NULL OR s.ends_at > now(3))) AS blocked_until,
         (SELECT count(*) FROM loans l WHERE l.borrower_id = b.id AND l.returned_at IS NULL) AS open_loans
    FROM borrowers b`;

export async function borrowerRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock?: Clock }) {
  app.get('/borrowers', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const q = paging.extend({ search: z.string().trim().max(100).optional(), blocked: z.enum(['true']).optional() }).parse(req.query);
    const params: unknown[] = [req.user.orgId];
    const where = ['b.org_id = $1'];
    if (q.search) {
      params.push(`%${q.search}%`);
      where.push(`(b.full_name LIKE $${params.length} OR b.code LIKE $${params.length} OR b.group_name LIKE $${params.length})`);
    }
    const inner = `${BORROWER_SELECT} WHERE ${where.join(' AND ')}`;
    const outer = q.blocked ? `SELECT * FROM (${inner}) x WHERE blocked_until IS NOT NULL` : `SELECT * FROM (${inner}) x`;
    const total = (await db.pool.query(`SELECT count(*) n FROM (${outer}) y`, params)).rows[0].n;
    params.push(q.pageSize, (q.page - 1) * q.pageSize);
    const { rows } = await db.pool.query(`${outer} ORDER BY full_name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    return { items: rows.map(toBorrower), total, page: q.page, pageSize: q.pageSize };
  });

  app.post('/borrowers', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const b = borrowerBody.parse(req.body);
    const code = normalizeCode(b.code);
    const cardCode = b.cardCode && normalizeCode(b.cardCode) !== code ? normalizeCode(b.cardCode) : null;
    await assertCodesFree(db, req.user.orgId, cardCode ? [code, cardCode] : [code]);
    try {
      const { rows } = await db.pool.query(
        `INSERT INTO borrowers (org_id, code, full_name, email, phone, group_name, notes, card_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *, NULL AS blocked_until, 0 AS open_loans`,
        [req.user.orgId, code, b.fullName, b.email ?? null, b.phone, b.groupName, b.notes, cardCode]
      );
      reply.code(201);
      return toBorrower(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', `Ya existe una persona con el código ${code} o con ese carnet.`);
      throw e;
    }
  });

  // Carga masiva desde Excel o CSV: crea o actualiza por código. Las filas inválidas se informan y no frenan el resto.
  app.post('/borrowers/import', { preHandler: app.requireAuth(ROLES.manage), bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { borrowers, dryRun } = z
      .object({ borrowers: z.array(z.unknown()).min(1).max(5000), dryRun: z.boolean().default(false) })
      .parse(req.body);
    const orgId = req.user.orgId;
    return runImport(db, dryRun, async (c) => {
      const errors: NonNullable<ImportResult['errors']> = [];
      const seen = new Set<string>();
      let created = 0;
      let updated = 0;
      for (const [index, raw] of borrowers.entries()) {
        const p = borrowerBody.safeParse(raw);
        if (!p.success) {
          errors.push({ index, message: rowError(p.error) });
          continue;
        }
        const b = p.data;
        const code = normalizeCode(b.code);
        if (seen.has(code)) {
          errors.push({ index, message: `El código ${code} está repetido en el archivo.` });
          continue;
        }
        seen.add(code);
        const values = [orgId, code, b.fullName, b.email ?? null, b.phone, b.groupName, b.notes];
        const existing = (await c.query('SELECT id FROM borrowers WHERE org_id = $1 AND code = $2 FOR UPDATE', [orgId, code])).rows[0];
        if (existing) {
          await c.query(
            `UPDATE borrowers SET full_name = $3, email = coalesce($4, email), phone = coalesce($5, phone),
                    group_name = coalesce($6, group_name), notes = coalesce($7, notes) WHERE org_id = $1 AND code = $2`,
            values
          );
          updated++;
        } else {
          await c.query('INSERT INTO borrowers (org_id, code, full_name, email, phone, group_name, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)', values);
          created++;
        }
      }
      return { created, updated, ...(errors.length ? { errors } : {}) };
    });
  });

  app.get('/borrowers/:id', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = (await db.pool.query(`${BORROWER_SELECT} WHERE b.id = $1 AND b.org_id = $2`, [id, req.user.orgId])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    const [loans, sanctions] = await Promise.all([
      db.pool.query(`${LOAN_SELECT} WHERE l.borrower_id = $1 ORDER BY l.checked_out_at DESC LIMIT 200`, [id]),
      db.pool.query('SELECT * FROM sanctions WHERE borrower_id = $1 ORDER BY created_at DESC LIMIT 200', [id]),
    ]);
    return { borrower: toBorrower(b), loans: loans.rows.map((r) => toLoan(r)), sanctions: sanctions.rows.map(toSanction) };
  });

  app.get('/borrowers/by-code/:code', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { code } = z.object({ code: z.string().min(1).max(64) }).parse(req.params);
    const b = (await db.pool.query(`${BORROWER_SELECT} WHERE b.org_id = $1 AND (b.code = $2 OR b.card_code = $2) ORDER BY (b.code = $2) DESC LIMIT 1`, [req.user.orgId, normalizeCode(code)])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    return toBorrower(b);
  });

  app.patch('/borrowers/:id', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = borrowerBody.omit({ code: true }).extend({ isActive: z.boolean() }).partial().parse(req.body);
    // cardCode: null lo quita; si no viene, queda como estaba
    const setsCard = b.cardCode !== undefined;
    const cardCode = b.cardCode ? normalizeCode(b.cardCode) : null;
    if (cardCode) await assertCodesFree(db, req.user.orgId, [cardCode], id);
    const { rows } = await db.pool.query(
      `UPDATE borrowers SET full_name = coalesce($3, full_name), email = coalesce($4, email), phone = coalesce($5, phone),
              group_name = coalesce($6, group_name), notes = coalesce($7, notes), is_active = coalesce($8, is_active),
              card_code = CASE WHEN $9 THEN NULLIF($10, code) ELSE card_code END
        WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, req.user.orgId, b.fullName ?? null, b.email ?? null, b.phone ?? null, b.groupName ?? null, b.notes ?? null, b.isActive ?? null, setsCard, cardCode]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    return toBorrower(rows[0]);
  });

  // --- Sanciones
  app.get('/sanctions', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { active } = z.object({ active: z.enum(['true', 'false']).default('true') }).parse(req.query);
    const { rows } = await db.pool.query(
      `SELECT s.*, b.full_name AS borrower_name FROM sanctions s JOIN borrowers b ON b.id = s.borrower_id
        WHERE s.org_id = $1 ${active === 'true' ? 'AND s.lifted_at IS NULL AND (s.ends_at IS NULL OR s.ends_at > $2)' : ''}
        ORDER BY s.created_at DESC LIMIT 500`,
      // Con el reloj de la app (el mismo con que se crean las sanciones), no con el de la base
      [req.user.orgId, clock?.now() ?? new Date()]
    );
    return { items: rows.map(toSanction) };
  });

  app.post('/sanctions', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const body = z
      .object({
        borrowerId: z.string().uuid(),
        kind: z.enum(['bloqueo', 'advertencia']),
        reason: z.string().trim().min(3).max(500),
        days: z.number().int().min(1).max(3650).optional(),
      })
      .parse(req.body);
    const ctx = ctxOf(req);
    const exists = await db.pool.query('SELECT 1 FROM borrowers WHERE id = $1 AND org_id = $2', [body.borrowerId, ctx.orgId]);
    if (!exists.rowCount) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    const endsAt = body.kind === 'bloqueo' && body.days ? new Date(Date.now() + body.days * 86_400_000) : null;
    const { rows } = await db.pool.query(
      `INSERT INTO sanctions (org_id, borrower_id, kind, reason, ends_at, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [ctx.orgId, body.borrowerId, body.kind, body.reason, endsAt, ctx.userId]
    );
    await emitEvent(db.pool, {
      orgId: ctx.orgId, type: 'persona.sancionada', entityId: body.borrowerId, borrowerId: body.borrowerId, actorId: ctx.userId, at: clock?.now() ?? new Date(),
      data: { tipo: body.kind, motivo: body.reason, hasta: endsAt ? endsAt.toISOString() : null },
    });
    reply.code(201);
    return toSanction(rows[0]);
  });

  app.post('/sanctions/:id/lift', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rows } = await db.pool.query(
      'UPDATE sanctions SET lifted_at = now(3) WHERE id = $1 AND org_id = $2 AND lifted_at IS NULL RETURNING *',
      [id, req.user.orgId]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Sanción no encontrada o ya levantada.');
    return toSanction(rows[0]);
  });
}
