import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  applyOverrides, FEATURE_LABEL, getPlanEntitlements, limitFor, minimumPlanFor, PLAN_LABEL,
  type EntitlementOverride, type Feature, type OrganizationEntitlements, type OrganizationUsage, type Plan, type PlanEntitlements, type UsageMetric,
} from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { expirePlans } from './planService';

/**
 * Servicio central de capacidades comerciales. Toda pregunta del tipo "¿esta organización puede…?" pasa por aquí;
 * la definición de cada plan está en packages/shared/src/entitlements.ts y las excepciones en org_entitlement_overrides.
 */

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler: exige que el plan de la organización (con sus excepciones) incluya la sección. Va después de requireAuth. */
    requireFeature(feature: Feature): (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export const toOverride = (r: any): EntitlementOverride => ({
  id: r.id,
  kind: r.kind,
  key: r.key,
  value: r.value,
  reason: r.reason,
  expiresAt: iso(r.expires_at),
  createdByName: r.created_by_name,
  createdAt: iso(r.created_at)!,
  revokedAt: iso(r.revoked_at),
  revokedByName: r.revoked_by_name ?? null,
  revokeReason: r.revoke_reason ?? null,
});

/** Excepciones vigentes (sin revocar ni vencidas), de la más antigua a la más reciente: la última gana. */
export async function activeOverrides(q: Queryable, orgId: string, now: Date): Promise<EntitlementOverride[]> {
  const { rows } = await q.query(
    `SELECT * FROM org_entitlement_overrides
      WHERE org_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $2)
      ORDER BY created_at, id`,
    [orgId, now]
  );
  return rows.map(toOverride);
}

/** Capacidades efectivas: lo del plan más las excepciones vigentes. */
export async function getOrganizationEntitlements(q: Queryable, orgId: string, now: Date): Promise<{ plan: Plan; entitlements: PlanEntitlements; overrides: EntitlementOverride[] }> {
  const org = (await q.query('SELECT plan FROM organizations WHERE id = $1', [orgId])).rows[0];
  if (!org) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
  const overrides = await activeOverrides(q, orgId, now);
  return { plan: org.plan, entitlements: applyOverrides(getPlanEntitlements(org.plan), overrides), overrides };
}

/** Lo que tendría la organización con otro plan, conservando sus excepciones (para validar un cambio de plan). */
export async function entitlementsForPlan(q: Queryable, orgId: string, plan: Plan, now: Date): Promise<PlanEntitlements> {
  return applyOverrides(getPlanEntitlements(plan), await activeOverrides(q, orgId, now));
}

export async function hasFeature(q: Queryable, orgId: string, feature: Feature, now: Date): Promise<boolean> {
  return (await getOrganizationEntitlements(q, orgId, now)).entitlements.enabledFeatures.includes(feature);
}
/** Las secciones de la web son las mismas capacidades. */
export const canAccessModule = hasFeature;

export async function getOrganizationUsage(q: Queryable, orgId: string, now: Date): Promise<OrganizationUsage> {
  const { rows } = await q.query(
    `SELECT
       CAST((SELECT count(*) FROM assets WHERE org_id = $1 AND status <> 'baja') AS SIGNED) AS assets,
       CAST((SELECT count(*) FROM users WHERE org_id = $1 AND is_active) AS SIGNED) AS users,
       CAST((SELECT count(*) FROM sites WHERE org_id = $1 AND is_active) AS SIGNED) AS sites,
       CAST((SELECT count(*) FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL) AS SIGNED) AS api_keys,
       CAST((SELECT count(*) FROM webhook_endpoints WHERE org_id = $1 AND is_active) AS SIGNED) AS webhooks,
       o.timezone
     FROM organizations o WHERE o.id = $1`,
    [orgId]
  );
  const r = rows[0];
  if (!r) throw new AppError('NOT_FOUND', 'Organización no encontrada.');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone }).format(now);
  const asked = (await q.query('SELECT questions FROM assistant_usage WHERE org_id = $1 AND day = $2', [orgId, day])).rows[0]?.questions ?? 0;
  return { assets: r.assets, users: r.users, sites: r.sites, apiKeys: r.api_keys, webhooks: r.webhooks, assistantQuestionsToday: asked };
}

const METRIC_LABEL: Record<UsageMetric, string> = { assets: 'activos', users: 'usuarios activos', sites: 'sedes activas' };

/**
 * Confirma que caben `adding` más de la métrica. Bloquea solo lo nuevo: lo que ya existe nunca se borra ni se oculta.
 * Dentro de una transacción, bloquea la fila de la organización para que dos altas a la vez no se salten el tope.
 */
export async function checkUsageLimit(q: Queryable, orgId: string, metric: UsageMetric, adding: number, now: Date) {
  if (adding <= 0) return;
  await q.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [orgId]);
  const { plan, entitlements } = await getOrganizationEntitlements(q, orgId, now);
  const limit = limitFor(entitlements, metric);
  if (limit === null) return;
  const used = (await getOrganizationUsage(q, orgId, now))[metric];
  if (used + adding > limit) {
    throw new AppError('PLAN_LIMIT', `Tu plan (${PLAN_LABEL[plan]}) permite ${limit} ${METRIC_LABEL[metric]} y ya tienes ${used}. Mejora el plan para agregar más.`, {
      metric,
      limit,
      used,
      ...(metric === 'assets' ? { assetLimit: limit } : {}),
    });
  }
}

/** Bloquea la organización y confirma que caben `adding` activos más. Llamar dentro de una transacción. */
export async function assertAssetCapacity(c: Queryable, orgId: string, adding: number, now: Date) {
  if (adding <= 0) return;
  await expirePlans(c, now, orgId);
  await checkUsageLimit(c, orgId, 'assets', adding, now);
}

export function featureError(feature: Feature) {
  const plan = minimumPlanFor(feature);
  return new AppError(
    'PLAN_FEATURE',
    plan ? `${FEATURE_LABEL[feature]} no está incluido en tu plan. Está desde el plan ${PLAN_LABEL[plan]}.` : `${FEATURE_LABEL[feature]} no está disponible.`,
    { feature, minimumPlan: plan }
  );
}

/** Lanza «no incluido en tu plan» si la organización no tiene la sección. Para usar dentro de los servicios. */
export async function assertFeature(q: Queryable, orgId: string, feature: Feature, now: Date) {
  if (!(await hasFeature(q, orgId, feature, now))) throw featureError(feature);
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | '*';
/**
 * Qué rutas pertenecen a cada sección. Es el único mapa: al registrar las rutas se les agrega la verificación,
 * así ninguna sección cerrada se abre por fuera de la web (API, app, kiosco o portal).
 * Las rutas públicas (sin sesión) del portal se verifican dentro del módulo.
 * Lo que depende de un dato y no de la ruta (WhatsApp, fotos y firmas, exportar la auditoría) se verifica en el servicio.
 */
export const FEATURE_ROUTES: Array<[Method, RegExp, Feature]> = [
  ['*', /^\/reservations(\/|$)/, 'reservas'],
  ['POST', /^\/loans\/:id\/renew$/, 'renovaciones'],
  ['POST', /^\/portal\/loans\/:id\/renew$/, 'renovaciones'],
  ['*', /^\/requests(\/|$)/, 'solicitudes'],
  ['*', /^\/approval-rules(\/|$)/, 'solicitudes'],
  ['POST', /^\/kiosk\/requests$/, 'solicitudes'],
  ['*', /^\/portal\/requests(\/|$)/, 'solicitudes'],
  ['*', /^\/assets\/:id\/maintenance$/, 'mantenimiento'],
  ['*', /^\/maintenance(\/|$)/, 'mantenimiento'],
  ['*', /^\/incidents(\/|$)/, 'incidencias'],
  ['POST', /^\/incidents\/:id\/maintenance$/, 'mantenimiento'],
  ['POST', /^\/(assets|borrowers)\/import$/, 'importacion'],
  ['GET', /^\/(metrics|metrics\/sites|reports\/:type)$/, 'informes_exportacion'],
  ['GET', /^\/metrics\/sites$/, 'multisede'],
  ['*', /^\/privacy(\/|$)/, 'habeas_data'],
  ['*', /^\/borrowers\/:id\/(consents|consents\/revoke|data-export|anonymize)$/, 'habeas_data'],
  ['*', /^\/portal\/(consent|privacy-requests|my-data)$/, 'habeas_data'],
  ['*', /^\/transfers(\/|$)/, 'multisede'],
  ['*', /^\/kiosks?(\/|$)/, 'autoservicio'],
  ['*', /^\/portal\/(me|assets|settings|requests|loans)(\/|$)/, 'autoservicio'],
  ['*', /^\/borrowers\/:id\/portal-(link|logout)$/, 'autoservicio'],
  ['*', /^\/(insights|borrowers\/:id\/risk)$/, 'inteligencia'],
  ['POST', /^\/assistant\/ask$/, 'asistente'],
  ['GET', /^\/assistant\/(anomalies|digest\/preview)$/, 'asistente'],
  ['*', /^\/(location\/|zones|trackers(?!\/ingest))/, 'ubicacion'],
  ['*', /^\/(api-keys|webhooks|events|automations)(\/|$)/, 'api_webhooks'],
  ['*', /^\/lockers(\/|$)/, 'lockers'],
  ['PATCH', /^\/branding$/, 'marca_blanca'],
];

/** Secciones que exige una ruta (sin el prefijo /api/v1). */
export function featuresForRoute(method: string, url: string): Feature[] {
  const path = url.replace(/^\/api\/v1/, '');
  return FEATURE_ROUTES.filter(([m, re]) => (m === '*' || m === method) && re.test(path)).map(([, , f]) => f);
}

export function registerFeatureGuard(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  const guard = (features: Feature[]) => async (req: FastifyRequest) => {
    if (!req.user?.orgId) throw new AppError('UNAUTHORIZED', 'Inicia sesión.');
    const { entitlements } = await getOrganizationEntitlements(db.pool, req.user.orgId, clock.now());
    // Las llaves de API solo funcionan si el plan incluye la API
    const needed = req.user.kind === 'api' ? [...features, 'api_webhooks' as const] : features;
    const missing = needed.find((f) => !entitlements.enabledFeatures.includes(f));
    if (missing) throw featureError(missing);
  };
  app.decorate('requireFeature', (feature: Feature) => guard([feature]));
  // Rutas sin sección propia: con llave de API también hace falta que el plan incluya la API
  const apiKeyGuard = async (req: FastifyRequest) => {
    if (req.user?.kind !== 'api') return;
    if (!(await hasFeature(db.pool, req.user.orgId, 'api_webhooks', clock.now()))) throw featureError('api_webhooks');
  };

  // La verificación va después de la de sesión (que define req.user), al final de los preHandler de cada ruta
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/v1/')) return;
    const methods = (Array.isArray(route.method) ? route.method : [route.method]).map(String);
    const features = [...new Set(methods.flatMap((m) => featuresForRoute(m, route.url)))];
    const pre = route.preHandler ? (Array.isArray(route.preHandler) ? route.preHandler : [route.preHandler]) : [];
    const hasAuth = pre.length > 0;
    if (features.length) route.preHandler = [...pre, guard(features)];
    else if (hasAuth) route.preHandler = [...pre, apiKeyGuard];
  });
}

export async function entitlementRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/entitlements', { preHandler: app.requireAuth(ROLES.read) }, async (req): Promise<OrganizationEntitlements> => {
    const now = clock.now();
    await expirePlans(db.pool, now, req.user.orgId);
    const { plan, entitlements, overrides } = await getOrganizationEntitlements(db.pool, req.user.orgId, now);
    const usage = await getOrganizationUsage(db.pool, req.user.orgId, now);
    const overLimit = (['assets', 'users', 'sites'] as const).filter((m) => {
      const l = limitFor(entitlements, m);
      return l !== null && usage[m] >= l;
    });
    // Al cliente no se le muestran el motivo interno ni quién la puso: solo qué cambia y hasta cuándo
    const visible = overrides.map(({ kind, key, value, expiresAt }) => ({ kind, key, value, expiresAt }));
    return { plan, entitlements, usage, overrides: visible, overLimit };
  });
}
