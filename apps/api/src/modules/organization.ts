import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { resolvePolicy } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import { AppError } from '../lib/errors';
import { hashPassword, passwordPolicyError } from '../lib/password';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam } from './context';
import { toCategory, toOrg, toUser } from './mappers';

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
});
const userPatch = z
  .object({ name: z.string().trim().min(2).max(120), role: z.enum(['admin', 'operador', 'consulta']), isActive: z.boolean() })
  .partial();

const categoryBody = z.object({
  name: z.string().trim().min(1).max(80),
  defaultLoanHours: z.number().int().min(1).max(24 * 365),
  requiresPhotos: z.boolean().default(false),
});

/** Organización, políticas, usuarios del equipo y categorías. */
export async function organizationRoutes(app: FastifyInstance, { db, bcryptRounds }: { db: Db; bcryptRounds: number }) {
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
    try {
      const { rows } = await db.pool.query(
        'INSERT INTO users (org_id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [req.user.orgId, body.email, body.name, body.role, await hashPassword(body.password, bcryptRounds)]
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
    const { rows } = await db.pool.query(
      `UPDATE users SET name = coalesce($3, name), role = coalesce($4, role), is_active = coalesce($5, is_active)
        WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, req.user.orgId, body.name ?? null, body.role ?? null, body.isActive ?? null]
    );
    return toUser(rows[0]);
  });

  // --- Categorías
  app.get('/categories', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM asset_categories WHERE org_id = $1 ORDER BY name', [req.user.orgId]);
    return { items: rows.map(toCategory) };
  });

  app.post('/categories', { preHandler: app.requireAuth(ROLES.manage) }, async (req, reply) => {
    const body = categoryBody.parse(req.body);
    try {
      const { rows } = await db.pool.query(
        'INSERT INTO asset_categories (org_id, name, default_loan_hours, requires_photos) VALUES ($1,$2,$3,$4) RETURNING *',
        [ctxOf(req).orgId, body.name, body.defaultLoanHours, body.requiresPhotos]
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
    const body = categoryBody.partial().parse(req.body);
    const { rows } = await db.pool.query(
      `UPDATE asset_categories SET name = coalesce($3, name), default_loan_hours = coalesce($4, default_loan_hours),
              requires_photos = coalesce($5, requires_photos)
        WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, req.user.orgId, body.name ?? null, body.defaultLoanHours ?? null, body.requiresPhotos ?? null]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Categoría no encontrada.');
    return toCategory(rows[0]);
  });
}
