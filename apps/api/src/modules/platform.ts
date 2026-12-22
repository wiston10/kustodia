import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Queryable } from '../db/db';
import { AppError } from '../lib/errors';
import type { LoginThrottle } from '../lib/loginThrottle';
import type { DynamicCodes } from '../lib/challenges';
import { verifyPassword } from '../lib/password';
import type { TokenClaims } from '../plugins/auth';
import type { Clock } from '../lib/clock';
import { systemClock } from '../lib/clock';
import {
  DEFAULT_PLAN_PRICES_COP, FEATURES, isNearLimit, isPaying, mrrByPlan, OVERRIDE_KINDS, PAID_PLANS, RENEWAL_DAYS, TRIAL_ENDING_DAYS,
  type CommercialOrg, type CommercialSummary, type Feature, type PaidPlan, type Plan,
} from '@kustodia/shared';
import { recordBillingChange, toBillingChange } from './billingLog';
import { toOverride } from './entitlements';
import { syncAssetLimits } from './planService';
import { paging } from './context';

/** Secciones que la API restringe por plan (todas, desde la matriz del 21-dic-2026): se pueden abrir o cerrar por organización. */
export const ENFORCED_FEATURES: Feature[] = [...FEATURES];
/** Límites de consumo que hoy se aplican. */
export const ENFORCED_USAGE_LIMITS = ['assistantQuestionsPerDay'] as const;

const reason = z.string().trim().min(5, 'Escribe el motivo del cambio (al menos 5 letras).').max(500);
const futureDate = z.string().datetime({ offset: true });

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
  .partial()
  .extend({
    /** Por qué se hace el cambio: queda en el registro comercial. */
    reason,
    /** Hasta cuándo dura un plan puesto a mano; sin valor, no vence. */
    planUntil: futureDate.nullish(),
  });

const overrideBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('asset_limit'), value: z.number().int().min(0).max(1_000_000) }),
  z.object({ kind: z.literal('user_limit'), value: z.number().int().min(0).max(1_000_000).nullable() }),
  z.object({ kind: z.literal('site_limit'), value: z.number().int().min(0).max(10_000).nullable() }),
  z.object({ kind: z.literal('feature'), key: z.enum(ENFORCED_FEATURES as [Feature, ...Feature[]]), value: z.boolean() }),
  z.object({ kind: z.literal('usage_limit'), key: z.enum(ENFORCED_USAGE_LIMITS), value: z.number().int().min(0).max(1_000_000).nullable() }),
]).and(z.object({ reason, expiresAt: futureDate.nullish() }));

/** Rutas del super admin: ve y gestiona todas las organizaciones. */
export async function platformRoutes(
  app: FastifyInstance,
  opts: { db: Db; throttle: LoginThrottle; dynamicCodes: DynamicCodes | null; clock?: Clock; prices?: Record<PaidPlan, number> }
) {
  const { db } = opts;
  const clock = opts.clock ?? systemClock;
  const platform = { preHandler: app.requirePlatform() };
  const orgExists = async (id: string) => {
    if (!(await db.pool.query('SELECT 1 FROM organizations WHERE id = $1', [id])).rowCount) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
  };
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
    const claims: TokenClaims = { sub: admin.id, orgId: '', role: 'owner', name: admin.name, kind: 'platform', tv: admin.token_version };
    return { token: app.jwt.sign(claims, { expiresIn: '4h' }), admin: { id: admin.id, name: admin.name, email: admin.email } };
  });

  app.post('/platform/logout-all', platform, async (req) => {
    await db.pool.query('UPDATE platform_admins SET token_version = token_version + 1 WHERE id = $1', [req.user.sub]);
    return { ok: true };
  });

  app.get('/platform/me', { preHandler: app.requirePlatform() }, async (req) => {
    const a = (await db.pool.query('SELECT id, name, email FROM platform_admins WHERE id = $1', [req.user.sub])).rows[0];
    return { admin: a };
  });

  app.get('/platform/organizations', platform, async () => {
    const { rows } = await db.pool.query(`
      SELECT o.*,
        CAST((SELECT count(*) FROM users u WHERE u.org_id = o.id) AS SIGNED) AS users,
        CAST((SELECT count(*) FROM assets a WHERE a.org_id = o.id AND a.status <> 'baja') AS SIGNED) AS assets,
        CAST((SELECT count(*) FROM loans l WHERE l.org_id = o.id AND l.returned_at IS NULL) AS SIGNED) AS open_loans,
        (SELECT min(email) FROM users u WHERE u.org_id = o.id AND u.role = 'owner') AS owner_email
      FROM organizations o ORDER BY o.created_at DESC`);
    return rows.map(toPlatformOrg);
  });

  /** Resumen comercial: ingreso recurrente, pruebas por terminar, renovaciones y candidatas a subir de plan. */
  app.get('/platform/commercial', platform, async (): Promise<CommercialSummary> => {
    const now = (opts.clock ?? { now: () => new Date() }).now();
    const prices = opts.prices ?? DEFAULT_PLAN_PRICES_COP;
    const day = 86_400_000;
    const ago30 = new Date(now.getTime() - 30 * day);
    const [orgs, pay] = await Promise.all([
      db.pool.query(`
        SELECT o.id, o.name, o.plan, o.billing_status, o.is_active, o.plan_until, o.asset_limit, o.created_at,
          CAST((SELECT count(*) FROM assets a WHERE a.org_id = o.id AND a.status <> 'baja') AS SIGNED) AS assets,
          (SELECT min(email) FROM users u WHERE u.org_id = o.id AND u.role = 'owner') AS owner_email
        FROM organizations o`),
      db.pool.query(
        `SELECT CAST(coalesce(sum(CASE WHEN paid_at >= $1 THEN amount_cop END), 0) AS SIGNED) last30,
                CAST(coalesce(sum(CASE WHEN paid_at < $1 THEN amount_cop END), 0) AS SIGNED) prev30,
                CAST(count(CASE WHEN paid_at >= $1 THEN 1 END) AS SIGNED) n30
           FROM payments WHERE status = 'aprobado' AND provider <> 'simulado' AND paid_at >= $2 AND paid_at <= $3`,
        [ago30, new Date(now.getTime() - 60 * day), now]),
    ]);
    const list = orgs.rows.map((o) => {
      const planUntil = o.plan_until ? new Date(o.plan_until) : null;
      const org: CommercialOrg = {
        id: o.id, name: o.name, plan: o.plan, ownerEmail: o.owner_email, planUntil: planUntil?.toISOString() ?? null, assets: Number(o.assets), assetLimit: Number(o.asset_limit),
      };
      return {
        org, planUntil, createdAt: new Date(o.created_at), active: Boolean(o.is_active),
        paying: isPaying({ plan: o.plan, billingStatus: o.billing_status, isActive: Boolean(o.is_active), planUntil }, now),
        trial: Boolean(o.is_active) && o.billing_status === 'prueba' && (!planUntil || planUntil > now),
      };
    });
    const within = (d: Date | null, days: number) => Boolean(d && d > now && d.getTime() - now.getTime() <= days * day);
    const mrr = mrrByPlan(list.map((x) => ({ plan: x.org.plan, paying: x.paying })), prices);
    const byDate = (a: { org: CommercialOrg }, b: { org: CommercialOrg }) => (a.org.planUntil ?? '').localeCompare(b.org.planUntil ?? '');
    return {
      mrrCop: Object.values(mrr).reduce((s, v) => s + v, 0),
      revenue: { last30Cop: Number(pay.rows[0].last30), previous30Cop: Number(pay.rows[0].prev30), payments30: Number(pay.rows[0].n30) },
      counts: {
        organizations: list.length,
        paying: list.filter((x) => x.paying).length,
        trials: list.filter((x) => x.trial).length,
        free: list.filter((x) => x.active && x.org.plan === 'gratis').length,
        suspended: list.filter((x) => !x.active).length,
        new30: list.filter((x) => x.createdAt >= ago30).length,
      },
      byPlan: (['gratis', ...PAID_PLANS] as Plan[]).map((plan) => ({
        plan,
        organizations: list.filter((x) => x.org.plan === plan).length,
        paying: list.filter((x) => x.org.plan === plan && x.paying).length,
        mrrCop: plan === 'gratis' ? 0 : mrr[plan],
      })),
      trialsEnding: list.filter((x) => x.trial && within(x.planUntil, TRIAL_ENDING_DAYS)).sort(byDate).map((x) => x.org),
      renewals: list.filter((x) => x.paying && within(x.planUntil, RENEWAL_DAYS)).sort(byDate).map((x) => x.org),
      nearLimit: list.filter((x) => x.active && isNearLimit(x.org.assets, x.org.assetLimit)).sort((a, b) => b.org.assets / b.org.assetLimit - a.org.assets / a.org.assetLimit).map((x) => x.org),
    };
  });

  app.patch<{ Params: { id: string } }>('/platform/organizations/:id', platform, async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = orgPatch.parse(req.body);
    const now = clock.now();
    if (body.customDomain && (await db.pool.query('SELECT 1 FROM organizations WHERE custom_domain = $1 AND id <> $2', [body.customDomain, id])).rowCount) {
      throw new AppError('CONFLICT', 'Ese dominio ya lo usa otra organización.');
    }
    if (body.planUntil && new Date(body.planUntil) <= now) throw new AppError('BAD_REQUEST', 'La fecha de vencimiento debe ser futura.');
    if (body.planUntil !== undefined && !body.plan) throw new AppError('BAD_REQUEST', 'El vencimiento se fija junto con el plan.');
    const actor = { id: req.user.sub, name: req.user.name };

    await db.tx(async (c) => {
      const before = (await c.query('SELECT * FROM organizations WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
      // Con una suscripción con tarjeta viva, su próximo aviso de Stripe pisaría el cambio: se cambia en Stripe.
      if (body.plan && before.stripe_subscription_id) {
        throw new AppError('CONFLICT', 'Esta organización paga con tarjeta (Stripe). Cambia o cancela la suscripción en Stripe antes de poner un plan a mano.');
      }
      if (body.plan) {
        // Un plan puesto a mano dura hasta planUntil (o no vence). El tiempo pagado que tuviera queda en el registro.
        await c.query(`UPDATE organizations SET plan = $2, plan_until = $3, billing_status = 'ninguna', billing_provider = NULL WHERE id = $1`, [
          id, body.plan, body.planUntil ? new Date(body.planUntil) : null,
        ]);
      }
      if (body.isActive !== undefined) await c.query('UPDATE organizations SET is_active = $2 WHERE id = $1', [id, body.isActive]);
      if (body.customDomain !== undefined) await c.query(`UPDATE organizations SET custom_domain = NULLIF($2, '') WHERE id = $1`, [id, body.customDomain]);
      if (body.assetLimit !== undefined) {
        // El límite a mano es una excepción: sobrevive al vencimiento y a los cambios de plan hasta que se revoque.
        await revokeActive(c, id, 'asset_limit', '', actor.name, `Reemplazada: ${body.reason}`, now);
        await c.query(
          `INSERT INTO org_entitlement_overrides (org_id, kind, \`key\`, value, reason, created_by, created_by_name, created_at) VALUES ($1,'asset_limit','',$2,$3,$4,$5,$6)`,
          [id, JSON.stringify(body.assetLimit), body.reason, actor.id, actor.name, now]
        );
      }
      await syncAssetLimits(c, now, id);
      const after = (await c.query('SELECT * FROM organizations WHERE id = $1', [id])).rows[0];
      await recordBillingChange(c, {
        orgId: id, actorKind: 'plataforma', actorId: actor.id, actorName: actor.name, action: 'cambio_manual',
        before: snapshot(before), after: snapshot(after), reason: body.reason, at: now,
      });
    });
    return toPlatformOrg(await orgRow(id));
  });

  const orgRow = async (id: string) =>
    (
      await db.pool.query(
        `SELECT o.*,
           CAST((SELECT count(*) FROM users u WHERE u.org_id = o.id) AS SIGNED) AS users,
           CAST((SELECT count(*) FROM assets a WHERE a.org_id = o.id AND a.status <> 'baja') AS SIGNED) AS assets,
           CAST((SELECT count(*) FROM loans l WHERE l.org_id = o.id AND l.returned_at IS NULL) AS SIGNED) AS open_loans,
           (SELECT min(email) FROM users u WHERE u.org_id = o.id AND u.role = 'owner') AS owner_email
         FROM organizations o WHERE o.id = $1`,
        [id]
      )
    ).rows[0];

  async function revokeActive(c: Queryable, orgId: string, kind: string, key: string, by: string, why: string, now: Date) {
    await c.query(
      `UPDATE org_entitlement_overrides SET revoked_at = $5, revoked_by_name = $6, revoke_reason = $7
        WHERE org_id = $1 AND kind = $2 AND \`key\` = $3 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $4)`,
      [orgId, kind, key, now, now, by, why]
    );
  }

  // --- Excepciones comerciales: límites o secciones fuera del plan, con motivo y vigencia
  app.get<{ Params: { id: string } }>('/platform/organizations/:id/overrides', platform, async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    await orgExists(id);
    const { rows } = await db.pool.query('SELECT * FROM org_entitlement_overrides WHERE org_id = $1 ORDER BY created_at DESC, id DESC', [id]);
    return { items: rows.map(toOverride), kinds: OVERRIDE_KINDS, features: ENFORCED_FEATURES, usageLimits: ENFORCED_USAGE_LIMITS };
  });

  app.post<{ Params: { id: string } }>('/platform/organizations/:id/overrides', platform, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = overrideBody.parse(req.body);
    const now = clock.now();
    if (body.expiresAt && new Date(body.expiresAt) <= now) throw new AppError('BAD_REQUEST', 'La fecha de vencimiento debe ser futura.');
    const key = 'key' in body ? body.key : '';
    const created = await db.tx(async (c) => {
      if (!(await c.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [id])).rowCount) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
      // Una sola vigente por clase y clave: la nueva reemplaza a la anterior
      await revokeActive(c, id, body.kind, key, req.user.name, `Reemplazada: ${body.reason}`, now);
      const row = (
        await c.query(
          `INSERT INTO org_entitlement_overrides (id, org_id, kind, \`key\`, value, reason, expires_at, created_by, created_by_name, created_at)
           VALUES (UUID(),$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [id, body.kind, key, JSON.stringify(body.value), body.reason, body.expiresAt ? new Date(body.expiresAt) : null, req.user.sub, req.user.name, now]
        )
      ).rows[0];
      await syncAssetLimits(c, now, id);
      await recordBillingChange(c, {
        orgId: id, actorKind: 'plataforma', actorId: req.user.sub, actorName: req.user.name, action: 'excepcion_creada',
        after: { kind: body.kind, key, value: body.value, expiresAt: body.expiresAt ?? null }, reason: body.reason, at: now,
      });
      return row;
    });
    reply.code(201);
    return toOverride(created);
  });

  app.post<{ Params: { id: string } }>('/platform/overrides/:id/revoke', platform, async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = z.object({ reason }).parse(req.body);
    const now = clock.now();
    return db.tx(async (c) => {
      const o = (await c.query('SELECT * FROM org_entitlement_overrides WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!o) throw new AppError('NOT_FOUND', 'Excepción no encontrada.');
      if (o.revoked_at) throw new AppError('CONFLICT', 'La excepción ya estaba revocada.');
      const r = (
        await c.query('UPDATE org_entitlement_overrides SET revoked_at = $2, revoked_by_name = $3, revoke_reason = $4 WHERE id = $1 RETURNING *', [
          id, now, req.user.name, body.reason,
        ])
      ).rows[0];
      await syncAssetLimits(c, now, o.org_id);
      await recordBillingChange(c, {
        orgId: o.org_id, actorKind: 'plataforma', actorId: req.user.sub, actorName: req.user.name, action: 'excepcion_revocada',
        before: { kind: o.kind, key: o.key, value: o.value, expiresAt: o.expires_at }, reason: body.reason, at: now,
      });
      return toOverride(r);
    });
  });

  // --- Registro comercial: cambios manuales, excepciones e incidencias de pago de todas las organizaciones
  app.get('/platform/billing-changes', platform, async (req) => {
    const q = paging.extend({ orgId: z.string().uuid().optional(), action: z.string().max(60).optional() }).parse(req.query);
    const where = '($1 IS NULL OR b.org_id = $1) AND ($2 IS NULL OR b.action = $2)';
    const params = [q.orgId ?? null, q.action ?? null];
    const [rows, total] = await Promise.all([
      db.pool.query(
        `SELECT b.*, o.name AS org_name FROM billing_changes b LEFT JOIN organizations o ON o.id = b.org_id WHERE ${where} ORDER BY b.id DESC LIMIT $3 OFFSET $4`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize]
      ),
      db.pool.query(`SELECT count(*) n FROM billing_changes b WHERE ${where}`, params),
    ]);
    return { items: rows.rows.map(toBillingChange), total: total.rows[0].n };
  });
}

/** Lo comercial de una organización, para el antes y el después del registro. */
function snapshot(o: Record<string, any>) {
  const d = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    plan: o.plan, assetLimit: o.asset_limit, isActive: Boolean(o.is_active), billingStatus: o.billing_status,
    billingProvider: o.billing_provider, planUntil: d(o.plan_until), customDomain: o.custom_domain,
  };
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
