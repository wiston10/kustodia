import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { resolvePolicy } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import { AppError } from '../lib/errors';
import { hashPassword, passwordPolicyError } from '../lib/password';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam } from './context';
import { resolveSite } from './sites';
import { toCategory, toOrg, toUser } from './mappers';
import { assertFeature, checkUsageLimit } from './entitlements';
import { systemClock, type Clock } from '../lib/clock';

const policyPatch = z
  .object({
    maxOpenLoansPerBorrower: z.number().int().min(1).max(100),
    autoBlockOnLate: z.boolean(),
    blockDaysPerLateDay: z.number().int().min(0).max(30),
    maxBlockDays: z.number().int().min(0).max(365),
    graceMinutes: z.number().int().min(0).max(24 * 60),
    damagedGoesToMaintenance: z.boolean(),
  })
  .partial();

const userBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(2).max(120),
  role: z.enum(['admin', 'operador', 'consulta']),
  password: z.string().min(1).max(200),
  siteId: z.string().uuid().nullish(),
});
const userPatch = z
  .object({ name: z.string().trim().min(2).max(120), role: z.enum(['admin', 'operador', 'consulta']), isActive: z.boolean(), siteId: z.string().uuid().nullable() })
  .partial();

const categoryBody = z.object({
  name: z.string().trim().min(1).max(80),
  defaultLoanHours: z.number().int().min(1).max(24 * 365),
  requiresPhotos: z.boolean().default(false),
  requiresSignature: z.boolean().default(false),
  requiresPersonPhoto: z.boolean().default(false),
  requiresApproval: z.boolean().default(false),
});

/** Organización, políticas, usuarios del equipo y categorías. */
export async function organizationRoutes(app: FastifyInstance, { db, bcryptRounds, clock = systemClock }: { db: Db; bcryptRounds: number; clock?: Clock }) {
  app.get('/organization', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM organizations WHERE id = $1', [req.user.orgId]);
    return toOrg(rows[0]);
  });

  app.patch('/organization', { preHandler: app.requireAuth(['owner']) }, async (req) => {
    const body = z.object({ name: z.string().trim().min(2).max(120).optional(), policy: policyPatch.optional() }).parse(req.body);
    const current = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [req.user.orgId])).rows[0];
    const policy = { ...resolvePolicy(current.policy), ...(body.policy ?? {}) };
    const { rows } = await db.pool.query(
      'UPDATE organizations SET name = coalesce($2, name), policy = $3 WHERE id = $1 RETURNING *',
      [req.user.orgId, body.name ?? null, policy]
    );
    return toOrg(rows[0]);
  });

  // --- Equipo
  app.get('/users', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM users WHERE org_id = $1 ORDER BY name', [req.user.orgId]);
    return { items: rows.map(toUser) };
  });

  app.post('/users', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const body = userBody.parse(req.body);
    if (body.role === 'admin' && req.user.role !== 'owner') {
      throw new AppError('FORBIDDEN', 'Solo el dueño puede crear administradores.');
    }
    const err = passwordPolicyError(body.password);
    if (err) throw new AppError('BAD_REQUEST', err);
    const siteId = body.siteId ? await resolveSite(db.pool, ctxOf(req), body.siteId) : null;
    await checkUsageLimit(db.pool, req.user.orgId, 'users', 1, clock.now());
    try {
      const { rows } = await db.pool.query(
        'INSERT INTO users (org_id, email, name, role, password_hash, site_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [req.user.orgId, body.email, body.name, body.role, await hashPassword(body.password, bcryptRounds), siteId]
      );
      reply.code(201);
      return toUser(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya existe un usuario con ese correo.');
      throw e;
    }
  });

  app.patch('/users/:id', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = userPatch.parse(req.body);
    const target = (await db.pool.query('SELECT * FROM users WHERE id = $1 AND org_id = $2', [id, req.user.orgId])).rows[0];
    if (!target) throw new AppError('NOT_FOUND', 'Usuario no encontrado.');
    if (target.role === 'owner') throw new AppError('FORBIDDEN', 'No se puede modificar al dueño de la organización.');
    if (body.role === 'admin' && req.user.role !== 'owner') throw new AppError('FORBIDDEN', 'Solo el dueño puede nombrar administradores.');
    if (target.role === 'admin' && req.user.role !== 'owner') throw new AppError('FORBIDDEN', 'Solo el dueño puede modificar administradores.');
    if (body.siteId) await resolveSite(db.pool, ctxOf(req), body.siteId);
    // Reactivar a alguien cuenta como un usuario más
    if (body.isActive === true && !target.is_active) await checkUsageLimit(db.pool, req.user.orgId, 'users', 1, clock.now());
    const { rows } = await db.pool.query(
      `UPDATE users SET name = coalesce($3, name), role = coalesce($4, role), is_active = coalesce($5, is_active),
              site_id = CASE WHEN $6 THEN $7 ELSE site_id END
        WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, req.user.orgId, body.name ?? null, body.role ?? null, body.isActive ?? null, body.siteId !== undefined, body.siteId ?? null]
    );
    return toUser(rows[0]);
  });

  // Cierra las sesiones abiertas de alguien del equipo (equipo perdido, salida de la persona). Mismas reglas que editarlo.
  app.post('/users/:id/logout-all', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const target = (await db.pool.query('SELECT * FROM users WHERE id = $1 AND org_id = $2', [id, req.user.orgId])).rows[0];
    if (!target) throw new AppError('NOT_FOUND', 'Usuario no encontrado.');
    if (target.role === 'owner' && target.id !== req.user.sub) throw new AppError('FORBIDDEN', 'No se pueden cerrar las sesiones del dueño.');
    if (target.role === 'admin' && req.user.role !== 'owner' && target.id !== req.user.sub) {
      throw new AppError('FORBIDDEN', 'Solo el dueño puede cerrar las sesiones de un administrador.');
    }
    await db.pool.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [id]);
    return { ok: true };
  });

  // --- Categorías
  app.get('/categories', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM asset_categories WHERE org_id = $1 ORDER BY name', [req.user.orgId]);
    return { items: rows.map(toCategory) };
  });

  /** Exigir fotos o firmas es de planes con «fotos y firmas»; el visto bueno, de planes con solicitudes. */
  const assertCategoryRules = async (orgId: string, b: { requiresPhotos?: boolean; requiresSignature?: boolean; requiresPersonPhoto?: boolean; requiresApproval?: boolean }) => {
    const now = clock.now();
    if (b.requiresPhotos || b.requiresSignature || b.requiresPersonPhoto) await assertFeature(db.pool, orgId, 'fotos_firmas', now);
    if (b.requiresApproval) await assertFeature(db.pool, orgId, 'solicitudes', now);
  };

  app.post('/categories', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const body = categoryBody.parse(req.body);
    await assertCategoryRules(req.user.orgId, body);
    try {
      const { rows } = await db.pool.query(
        'INSERT INTO asset_categories (org_id, name, default_loan_hours, requires_photos, requires_signature, requires_person_photo, requires_approval) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [ctxOf(req).orgId, body.name, body.defaultLoanHours, body.requiresPhotos, body.requiresSignature, body.requiresPersonPhoto, body.requiresApproval]
      );
      reply.code(201);
      return toCategory(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya existe una categoría con ese nombre.');
      throw e;
    }
  });

  app.patch('/categories/:id', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    // Aquí no sirven los valores por defecto: lo que no venga debe quedar como estaba.
    const body = z
      .object({ name: categoryBody.shape.name, defaultLoanHours: categoryBody.shape.defaultLoanHours, requiresPhotos: z.boolean(), requiresSignature: z.boolean(), requiresPersonPhoto: z.boolean(), requiresApproval: z.boolean() })
      .partial()
      .parse(req.body);
    await assertCategoryRules(req.user.orgId, body);
    const { rows } = await db.pool.query(
      `UPDATE asset_categories SET name = coalesce($3, name), default_loan_hours = coalesce($4, default_loan_hours),
              requires_photos = coalesce($5, requires_photos), requires_signature = coalesce($6, requires_signature),
              requires_person_photo = coalesce($7, requires_person_photo), requires_approval = coalesce($8, requires_approval)
        WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, req.user.orgId, body.name ?? null, body.defaultLoanHours ?? null, body.requiresPhotos ?? null, body.requiresSignature ?? null, body.requiresPersonPhoto ?? null, body.requiresApproval ?? null]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Categoría no encontrada.');
    return toCategory(rows[0]);
  });
}
