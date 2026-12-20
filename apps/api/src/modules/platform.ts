import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/db';
import { AppError } from '../lib/errors';
import type { LoginThrottle } from '../lib/loginThrottle';
import type { DynamicCodes } from '../lib/challenges';
import { verifyPassword } from '../lib/password';
import type { TokenClaims } from '../plugins/auth';

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
  dynamicCodeId: z.string().max(100).optional(),
  dynamicCode: z.string().max(10).optional(),
});
const orgPatch = z
  .object({
    plan: z.enum(['gratis', 'basico', 'pro', 'empresarial']),
    assetLimit: z.number().int().min(0).max(1_000_000),
    isActive: z.boolean(),
    /** Dominio propio; '' lo quita. Antes hay que apuntarlo a este servidor con su certificado. */
    customDomain: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .regex(/^$|^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Escribe solo el dominio, por ejemplo prestamos.miempresa.com.'),
  })
  .partial();

/** Rutas del super admin: ve y gestiona todas las organizaciones. */
export async function platformRoutes(app: FastifyInstance, opts: { db: Db; throttle: LoginThrottle; dynamicCodes: DynamicCodes | null }) {
  const { db } = opts;
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/platform/login', limit, async (req) => {
    const body = loginBody.parse(req.body);
    if (opts.dynamicCodes && !opts.dynamicCodes.verify(body.dynamicCodeId, body.dynamicCode)) {
      throw new AppError('BAD_REQUEST', 'La clave dinámica no coincide o ya venció. Copia la clave que se muestra ahora.', {
        field: 'dynamicCode',
      });
    }
    const key = `platform:${body.email}`;
    const locked = opts.throttle.lockedSeconds(key);
    if (locked > 0) {
      throw new AppError('LOCKED', `Demasiados intentos fallidos. Intenta de nuevo en ${locked} segundos.`, {
        retryAfterSeconds: locked,
      });
    }
    const admin = (await db.pool.query('SELECT * FROM platform_admins WHERE lower(email) = $1', [body.email])).rows[0];
    const ok = await verifyPassword(body.password, admin?.password_hash);
    if (!admin || !ok || !admin.is_active) {
      opts.throttle.recordFailure(key);
      throw new AppError('UNAUTHORIZED', 'Correo o contraseña incorrectos.');
    }
    opts.throttle.recordSuccess(key);
    const claims: TokenClaims = { sub: admin.id, orgId: '', role: 'owner', name: admin.name, kind: 'platform' };
    return { token: app.jwt.sign(claims, { expiresIn: '4h' }), admin: { id: admin.id, name: admin.name, email: admin.email } };
  });

  app.get('/platform/me', { preHandler: app.requirePlatform() }, async (req) => {
    const a = (await db.pool.query('SELECT id, name, email FROM platform_admins WHERE id = $1', [req.user.sub])).rows[0];
    return { admin: a };
  });

  app.get('/platform/organizations', { preHandler: app.requirePlatform() }, async () => {
    const { rows } = await db.pool.query(`
      SELECT o.*,
        CAST((SELECT count(*) FROM users u WHERE u.org_id = o.id) AS SIGNED) AS users,
        CAST((SELECT count(*) FROM assets a WHERE a.org_id = o.id) AS SIGNED) AS assets,
        CAST((SELECT count(*) FROM loans l WHERE l.org_id = o.id AND l.returned_at IS NULL) AS SIGNED) AS open_loans,
        (SELECT min(email) FROM users u WHERE u.org_id = o.id AND u.role = 'owner') AS owner_email
      FROM organizations o ORDER BY o.created_at DESC`);
    return rows.map(toPlatformOrg);
  });

  app.patch<{ Params: { id: string } }>('/platform/organizations/:id', { preHandler: app.requirePlatform() }, async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = orgPatch.parse(req.body);
    if (body.customDomain && (await db.pool.query('SELECT 1 FROM organizations WHERE custom_domain = $1 AND id <> $2', [body.customDomain, id])).rowCount) {
      throw new AppError('CONFLICT', 'Ese dominio ya lo usa otra organización.');
    }
    const { rows } = await db.pool.query(
      `UPDATE organizations SET
         plan = COALESCE($2, plan),
         -- Un plan puesto a mano no vence; si la organización tiene suscripción, la próxima renovación lo actualiza.
         plan_until = CASE WHEN $2 IS NULL THEN plan_until END,
         billing_status = CASE WHEN $2 IS NULL THEN billing_status ELSE 'ninguna' END,
         billing_provider = CASE WHEN $2 IS NULL THEN billing_provider END,
         asset_limit = COALESCE($3, asset_limit), is_active = COALESCE($4, is_active),
         custom_domain = CASE WHEN $5 IS NULL THEN custom_domain ELSE NULLIF($5, '') END
       WHERE id = $1 RETURNING *, 0 AS users, 0 AS assets, 0 AS open_loans, NULL AS owner_email`,
      [id, body.plan ?? null, body.assetLimit ?? null, body.isActive ?? null, body.customDomain ?? null]
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
    return toPlatformOrg(rows[0]);
  });
}

function toPlatformOrg(r: Record<string, any>) {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    sector: r.sector,
    plan: r.plan,
    assetLimit: r.asset_limit,
    isActive: r.is_active,
    createdAt: new Date(r.created_at).toISOString(),
    users: r.users,
    assets: r.assets,
    openLoans: r.open_loans,
    billingStatus: r.billing_status,
    planUntil: r.plan_until ? new Date(r.plan_until).toISOString() : null,
    ownerEmail: r.owner_email,
    customDomain: r.custom_domain,
  };
}
