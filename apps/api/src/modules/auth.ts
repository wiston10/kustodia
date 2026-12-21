import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PLAN_ASSET_LIMITS, SECTOR_TEMPLATES, DEFAULT_POLICY, type Sector } from '@kustodia/shared';
import type { Db } from '../db/db';
import { isUniqueViolation } from '../db/db';
import { AppError } from '../lib/errors';
import { LoginThrottle } from '../lib/loginThrottle';
import type { DynamicCodes } from '../lib/challenges';
import { hashPassword, passwordPolicyError, verifyPassword } from '../lib/password';
import type { TokenClaims } from '../plugins/auth';
import type { Clock } from '../lib/clock';
import type { BillingService } from './billing';
import { toOrg, toUser } from './mappers';
import { expirePlans } from './planService';

const SECTORS = Object.keys(SECTOR_TEMPLATES) as [Sector, ...Sector[]];

const registerBody = z.object({
  organizationName: z.string().trim().min(2).max(120),
  sector: z.enum(SECTORS),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
  /** Categorías de la plantilla que se quieren cargar; sin valor, todas. */
  categories: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  /** Empezar con la prueba gratis de este plan; sin valor, plan gratis. */
  trialPlan: z.enum(['basico', 'pro']).optional(),
});
const loginBody = z.object({
  email: z.string().trim().toLowerCase().min(1).max(200),
  password: z.string().min(1).max(200),
  dynamicCodeId: z.string().max(100).optional(),
  dynamicCode: z.string().max(10).optional(),
});

export function slugify(name: string) {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'org'
  );
}

export async function authRoutes(
  app: FastifyInstance,
  opts: { db: Db; bcryptRounds: number; allowSignup: boolean; billing: BillingService; clock: Clock; throttle: LoginThrottle; dynamicCodes: DynamicCodes | null }
) {
  const { db } = opts;
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  // Registro: crea la organización, su dueño y las categorías de la plantilla del sector.
  app.post('/auth/register', limit, async (req, reply) => {
    if (!opts.allowSignup) throw new AppError('FORBIDDEN', 'El registro de nuevas organizaciones está deshabilitado.');
    const body = registerBody.parse(req.body);
    const policyErr = passwordPolicyError(body.password);
    if (policyErr) throw new AppError('BAD_REQUEST', policyErr);
    const hash = await hashPassword(body.password, opts.bcryptRounds);

    const result = await db.tx(async (c) => {
      let slug = slugify(body.organizationName);
      const taken = await c.query('SELECT 1 FROM organizations WHERE slug = $1', [slug]);
      if (taken.rowCount) slug = `${slug}-${Math.random().toString(36).slice(2, 7)}`;
      const org = (
        await c.query(
          `INSERT INTO organizations (name, slug, sector, plan, asset_limit, policy)
           VALUES ($1,$2,$3,'gratis',$4,$5) RETURNING *`,
          [body.organizationName, slug, body.sector, PLAN_ASSET_LIMITS.gratis, DEFAULT_POLICY]
        )
      ).rows[0];
      let user;
      try {
        user = (
          await c.query(
            `INSERT INTO users (org_id, email, name, role, password_hash) VALUES ($1,$2,$3,'owner',$4) RETURNING *`,
            [org.id, body.email, body.name, hash]
          )
        ).rows[0];
      } catch (e) {
        if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya existe una cuenta con ese correo.');
        throw e;
      }
      for (const cat of SECTOR_TEMPLATES[body.sector].categories) {
        if (body.categories && !body.categories.includes(cat.name)) continue;
        await c.query(
          'INSERT INTO asset_categories (org_id, name, default_loan_hours, requires_photos) VALUES ($1,$2,$3,$4)',
          [org.id, cat.name, cat.defaultLoanHours, Boolean(cat.requiresPhotos)]
        );
      }
      await c.query(`INSERT INTO sites (org_id, name) VALUES ($1, 'Sede principal')`, [org.id]);
      if (body.trialPlan) await opts.billing.startTrial(c, org.id, body.trialPlan);
      const saved = (await c.query('SELECT * FROM organizations WHERE id = $1', [org.id])).rows[0];
      return { org: toOrg(saved), user: toUser(user) };
    });

    const claims: TokenClaims = { sub: result.user.id, orgId: result.org.id, role: 'owner', name: result.user.name };
    reply.code(201);
    return { token: app.jwt.sign(claims), ...result };
  });

  // Clave dinámica: 4 dígitos que cambian cada 45 s y se copian en el login. Un solo uso.
  app.post('/auth/dynamic-code', limit, async () => {
    if (!opts.dynamicCodes) return { required: false };
    return { required: true, ...opts.dynamicCodes.issue() };
  });

  app.post('/auth/login', limit, async (req) => {
    const body = loginBody.parse(req.body);
    if (opts.dynamicCodes && !opts.dynamicCodes.verify(body.dynamicCodeId, body.dynamicCode)) {
      throw new AppError('BAD_REQUEST', 'La clave dinámica no coincide o ya venció. Copia la clave que se muestra ahora.', {
        field: 'dynamicCode',
      });
    }
    const key = body.email;
    const locked = opts.throttle.lockedSeconds(key);
    if (locked > 0) {
      throw new AppError('LOCKED', `Demasiados intentos fallidos. Intenta de nuevo en ${locked} segundos.`, {
        retryAfterSeconds: locked,
      });
    }
    const { rows } = await db.pool.query('SELECT * FROM users WHERE lower(email) = $1', [body.email]);
    const user = rows[0];
    const ok = await verifyPassword(body.password, user?.password_hash);
    if (!user || !ok || !user.is_active) {
      opts.throttle.recordFailure(key);
      throw new AppError('UNAUTHORIZED', 'Correo o contraseña incorrectos.');
    }
    opts.throttle.recordSuccess(key);
    const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [user.org_id])).rows[0];
    if (!org.is_active) throw new AppError('FORBIDDEN', 'Tu organización está suspendida. Contacta al soporte de Kustodia.');
    const claims: TokenClaims = { sub: user.id, orgId: user.org_id, role: user.role, name: user.name, tv: user.token_version };
    return { token: app.jwt.sign(claims), user: toUser(user), org: toOrg(org) };
  });

  app.get('/auth/me', { preHandler: app.requireAuth() }, async (req) => {
    await expirePlans(db.pool, opts.clock.now(), req.user.orgId);
    const user = (await db.pool.query('SELECT * FROM users WHERE id = $1', [req.user.sub])).rows[0];
    const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [req.user.orgId])).rows[0];
    return { user: toUser(user), org: toOrg(org) };
  });

  // Cierra todas las sesiones de esta cuenta, en todos los equipos (incluida esta).
  app.post('/auth/logout-all', { preHandler: app.requireAuth() }, async (req) => {
    await db.pool.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.sub]);
    return { ok: true };
  });
}
