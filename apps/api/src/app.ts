import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { DEFAULT_PLAN_PRICES_COP } from '@kustodia/shared';
import type { Db } from './db/db';
import { AppError } from './lib/errors';
import { WEB_CSP } from './lib/webSecurity';
import { systemClock, type Clock } from './lib/clock';
import { LoginThrottle } from './lib/loginThrottle';
import authPlugin from './plugins/auth';
import { authRoutes } from './modules/auth';
import { organizationRoutes } from './modules/organization';
import { assetRoutes } from './modules/assets';
import { importRoutes } from './modules/imports';
import { siteRoutes } from './modules/sites';
import { borrowerRoutes } from './modules/borrowers';
import { createLoanService, loanRoutes } from './modules/loans';
import { assistantRoutes, type AssistantConfig } from './modules/assistant';
import { createInsights, insightRoutes } from './modules/insights';
import { brandingRoutes } from './modules/branding';
import { createPrivacy, privacyRoutes } from './modules/privacy';
import { createLockers, lockerRoutes } from './modules/lockers';
import { locationRoutes, purgePositions } from './modules/location';
import { kioskRoutes } from './modules/kiosk';
import { portalRoutes } from './modules/portal';
import { createDecisions, requestRoutes } from './modules/requests';
import { reservationRoutes } from './modules/reservations';
import { dashboardRoutes } from './modules/dashboard';
import { operationsRoutes } from './modules/operations';
import { incidentRoutes } from './modules/incidents';
import { approvalRuleRoutes, runApprovalNotices } from './modules/approvals';
import { runWeeklyDigest } from './modules/digest';
import { automationRoutes, runAutomations } from './modules/automation';
import { domainEventRoutes } from './modules/domainEvents';
import { auditHook, auditRoutes } from './modules/audit';
import { offlineRoutes } from './modules/offline';
import { reportRoutes } from './modules/reports';
import { apiKeyRoutes, createKeyAuth } from './modules/apiKeys';
import { createWebhookSender, webhookRoutes } from './modules/webhooks';
import { openapi } from './openapi';
import { platformRoutes } from './modules/platform';
import { passkeyRoutes, type WebAuthnConfig } from './modules/passkeys';
import { billingRoutes, createBillingService, type BillingConfig } from './modules/billing';
import { createNotifier, notificationRoutes } from './modules/notifications';
import { createMessenger, type Messenger } from './lib/messenger';
import { expirePlans, syncAssetLimits } from './modules/planService';
import { entitlementRoutes, registerFeatureGuard } from './modules/entitlements';
import { createJobs, type Jobs } from './jobs';
import { DynamicCodes } from './lib/challenges';

declare module 'fastify' {
  interface FastifyInstance {
    /** Tareas periódicas: el servidor las arranca, los tests las corren a mano. */
    jobs: Jobs;
  }
}

export interface AppDeps {
  db: Db;
  jwtSecret: string;
  jwtExpiresIn?: string;
  corsOrigin?: string;
  bcryptRounds?: number;
  allowSignup?: boolean;
  loginMaxAttempts?: number;
  clock?: Clock;
  /** Exigir la clave dinámica en el login (por defecto sí). */
  requireDynamicCode?: boolean;
  webauthn?: WebAuthnConfig;
  billing?: BillingConfig;
  /** Canales de aviso; por defecto simulados (no envían nada). */
  messenger?: Messenger;
  /** Asistente con IA; sin motor responde solo el modo básico. */
  assistant?: AssistantConfig;
  /** Permitir webhooks a http y a redes privadas: solo desarrollo y pruebas. */
  webhooksAllowPrivate?: boolean;
  logger?: FastifyServerOptions['logger'];
  /** Clave para POST /api/v1/internal/jobs: un cron externo corre las tareas (hostings que duermen la app). */
  jobsToken?: string;
  /** Carpeta con la web compilada (apps/web/dist): la API la sirve en el mismo dominio, sin Nginx. */
  webDist?: string;
}

/** Construye la app sin abrir puertos: la usan el servidor y los tests. */
export async function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: true, bodyLimit: 1024 * 1024 });
  const clock = deps.clock ?? systemClock;
  const db = deps.db;
  const bcryptRounds = deps.bcryptRounds ?? 11;

  // La API responde JSON con la política estricta de helmet; las páginas de la web llevan WEB_CSP (ver abajo).
  await app.register(helmet);
  await app.register(cors, { origin: deps.corsOrigin ? deps.corsOrigin.split(',').map((s) => s.trim()) : false });
  await app.register(rateLimit, { global: false });
  await app.register(authPlugin, { secret: deps.jwtSecret, expiresIn: deps.jwtExpiresIn ?? '12h', db, keyAuth: createKeyAuth(db, clock) });
  registerFeatureGuard(app, { db, clock });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, ...(err.details ?? {}) });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({
        error: 'BAD_REQUEST',
        message: first ? `Dato inválido en "${first.path.join('.')}": ${first.message}` : 'Datos inválidos.',
        issues: err.issues,
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ error: 'LOCKED', message: 'Demasiadas solicitudes. Espera un momento.' });
    if (status && status < 500) return reply.code(status).send({ error: 'BAD_REQUEST', message: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: 'INTERNAL', message: 'Error interno del servidor.' });
  });

  const loans = createLoanService(db, clock);
  const billing = createBillingService(db, clock, deps.billing ?? { appUrl: 'http://localhost:3000', prices: DEFAULT_PLAN_PRICES_COP });
  const notifier = createNotifier(
    db,
    clock,
    deps.messenger ?? createMessenger({ simulated: true, defaultCountry: '57' }),
    deps.billing?.appUrl ?? 'http://localhost:3000'
  );
  const insights = createInsights(db, clock);
  const decisions = createDecisions(db, clock, notifier);
  const appUrl = deps.billing?.appUrl ?? 'http://localhost:3000';
  const allowPrivate = deps.webhooksAllowPrivate ?? false;
  const sender = createWebhookSender(db, clock, allowPrivate);
  const lockers = createLockers(db, clock, sender);
  const privacy = createPrivacy(db, clock);
  const allowSignup = deps.allowSignup ?? true;
  const throttle = new LoginThrottle(deps.loginMaxAttempts ?? 5, 5 * 60_000, clock);
  const dynamicCodes = deps.requireDynamicCode === false ? null : new DynamicCodes(clock);
  const webauthn: WebAuthnConfig = deps.webauthn ?? { rpID: 'localhost', rpName: 'Kustodia', origins: ['http://localhost:3000'] };

  await app.register(
    async (v1) => {
      auditHook(v1, { db, clock });
      v1.get('/health', async () => {
        await db.pool.query('SELECT 1');
        return { status: 'ok' };
      });
      await v1.register(authRoutes, { db, bcryptRounds, allowSignup, billing, clock, throttle, dynamicCodes });
      await v1.register(billingRoutes, { db, billing, clock, allowSignup });
      await v1.register(entitlementRoutes, { db, clock });
      await v1.register(passkeyRoutes, { db, webauthn, clock });
      await v1.register(organizationRoutes, { db, bcryptRounds, clock });
      await v1.register(assetRoutes, { db, clock });
      await v1.register(importRoutes, { db, clock });
      await v1.register(siteRoutes, { db, clock });
      await v1.register(borrowerRoutes, { db, clock });
      await v1.register(loanRoutes, { db, loans, clock });
      await v1.register(requestRoutes, { db, clock, decisions });
      await v1.register(portalRoutes, { db, clock, messenger: notifier.messenger, appUrl, decisions, privacy });
      await v1.register(brandingRoutes, { db });
      await v1.register(privacyRoutes, { db, clock, privacy });
      await v1.register(kioskRoutes, { db, clock, loans, lockers, appUrl });
      await v1.register(locationRoutes, { db, clock, notifier });
      await v1.register(lockerRoutes, { db, lockers, allowPrivate });
      await v1.register(reservationRoutes, { db, clock });
      await v1.register(notificationRoutes, { db, notifier, clock });
      await v1.register(dashboardRoutes, { db, clock });
      await v1.register(operationsRoutes, { db, clock });
      await v1.register(incidentRoutes, { db, clock, notifier });
      await v1.register(approvalRuleRoutes, { db });
      v1.get('/openapi.json', async () => openapi(deps.billing?.appUrl ?? 'http://localhost:3000'));
      await v1.register(apiKeyRoutes, { db, clock });
      await v1.register(webhookRoutes, { db, clock, sender, allowPrivate });
      await v1.register(domainEventRoutes, { db });
      await v1.register(automationRoutes, { db, clock });
      await v1.register(offlineRoutes, { db, clock });
      await v1.register(reportRoutes, { db, clock });
      await v1.register(insightRoutes, { db, insights });
      await v1.register(assistantRoutes, { db, clock, insights, assistant: deps.assistant ?? { engine: null, dailyLimit: 100 }, appUrl });
      await v1.register(auditRoutes, { db });
      await v1.register(platformRoutes, { db, throttle, dynamicCodes, clock, prices: deps.billing?.prices ?? DEFAULT_PLAN_PRICES_COP });
    },
    { prefix: '/api/v1' }
  );

  app.decorate(
    'jobs',
    createJobs(
      db,
      [
        { name: 'vencimiento de planes', run: () => expirePlans(db.pool, clock.now()) },
        { name: 'excepciones comerciales vencidas', run: () => syncAssetLimits(db.pool, clock.now()) },
        { name: 'aprobaciones', run: () => runApprovalNotices(db, clock, notifier) },
        { name: 'resumen semanal', run: () => runWeeklyDigest(db, clock, notifier) },
        { name: 'reglas automáticas', run: () => runAutomations(db, clock, notifier) },
        { name: 'avisos', run: () => notifier.run() },
        { name: 'webhooks', run: () => sender.run() },
        { name: 'firmas y fotos antiguas', run: () => privacy.purgeImages() },
        { name: 'posiciones antiguas', run: () => purgePositions(db.pool, clock.now()) },
      ],
      app.log
    )
  );
  app.addHook('onClose', async () => app.jobs.stop());

  if (deps.jobsToken) {
    const expected = createHash('sha256').update(deps.jobsToken).digest();
    app.post('/api/v1/internal/jobs', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
      const given = createHash('sha256').update(String(req.headers['x-jobs-token'] ?? '')).digest();
      if (!timingSafeEqual(given, expected)) return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Clave de tareas inválida.' });
      await app.jobs.run();
      return { ok: true };
    });
  }

  if (deps.webDist) {
    await app.register(fastifyStatic, {
      root: deps.webDist,
      wildcard: false,
      // /.well-known/assetlinks.json: enlaza la app de Android con este dominio
      serveDotFiles: true,
      dotfiles: 'allow',
      setHeaders(res, file) {
        res.header('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.addHook('onSend', async (req, reply) => {
      if (req.url.startsWith('/api/')) return;
      reply.header('Permissions-Policy', 'camera=(self), geolocation=(self)');
      reply.header('Content-Security-Policy', WEB_CSP);
    });
    // Rutas de React (/entrar, /plataforma…): todo GET que no sea de la API ni un archivo devuelve index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !path.extname(req.url.split('?')[0]!)) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'No existe.' });
    });
  }

  return app;
}
