import Fastify, { type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Db } from './db/db';
import { AppError } from './lib/errors';
import { systemClock, type Clock } from './lib/clock';
import { LoginThrottle } from './lib/loginThrottle';
import authPlugin from './plugins/auth';
import { authRoutes } from './modules/auth';
import { organizationRoutes } from './modules/organization';
import { assetRoutes } from './modules/assets';
import { borrowerRoutes } from './modules/borrowers';
import { createLoanService, loanRoutes } from './modules/loans';
import { reservationRoutes } from './modules/reservations';
import { dashboardRoutes } from './modules/dashboard';
import { platformRoutes } from './modules/platform';
import { passkeyRoutes, type WebAuthnConfig } from './modules/passkeys';
import { DynamicCodes } from './lib/challenges';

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
  logger?: FastifyServerOptions['logger'];
}

/** Construye la app sin abrir puertos: la usan el servidor y los tests. */
export async function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: true, bodyLimit: 1024 * 1024 });
  const clock = deps.clock ?? systemClock;
  const db = deps.db;
  const bcryptRounds = deps.bcryptRounds ?? 11;

  await app.register(helmet);
  await app.register(cors, { origin: deps.corsOrigin ? deps.corsOrigin.split(',').map((s) => s.trim()) : false });
  await app.register(rateLimit, { global: false });
  await app.register(authPlugin, { secret: deps.jwtSecret, expiresIn: deps.jwtExpiresIn ?? '12h', db });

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
  const throttle = new LoginThrottle(deps.loginMaxAttempts ?? 5, 5 * 60_000, clock);
  const dynamicCodes = deps.requireDynamicCode === false ? null : new DynamicCodes(clock);
  const webauthn: WebAuthnConfig = deps.webauthn ?? { rpID: 'localhost', rpName: 'Kustodia', origins: ['http://localhost:3000'] };

  await app.register(
    async (v1) => {
      v1.get('/health', async () => {
        await db.pool.query('SELECT 1');
        return { status: 'ok' };
      });
      await v1.register(authRoutes, { db, bcryptRounds, allowSignup: deps.allowSignup ?? true, throttle, dynamicCodes });
      await v1.register(passkeyRoutes, { db, webauthn, clock });
      await v1.register(organizationRoutes, { db, bcryptRounds });
      await v1.register(assetRoutes, { db, clock });
      await v1.register(borrowerRoutes, { db });
      await v1.register(loanRoutes, { db, loans, clock });
      await v1.register(reservationRoutes, { db, clock });
      await v1.register(dashboardRoutes, { db, clock });
      await v1.register(platformRoutes, { db, throttle, dynamicCodes });
    },
    { prefix: '/api/v1' }
  );

  return app;
}
