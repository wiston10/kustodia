import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { billingConfig, loadConfig, messengerConfig } from './config/env';
import { createDb, createPool } from './db/db';
import { migrate } from './db/migrate';
import { createClaudeEngine } from './lib/assistant';
import { createMessenger } from './lib/messenger';

const config = loadConfig();
if (config.MIGRATE_ON_START) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  await migrate(config.DATABASE_URL, process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'));
}
const pool = createPool(config.DATABASE_URL, 15);

const app = await buildApp({
  db: createDb(pool),
  jwtSecret: config.API_JWT_SECRET,
  jwtExpiresIn: config.API_JWT_EXPIRES_IN,
  corsOrigin: config.API_CORS_ORIGIN,
  bcryptRounds: config.BCRYPT_ROUNDS,
  allowSignup: config.ALLOW_SIGNUP,
  requireDynamicCode: config.DYNAMIC_CODE,
  webauthn: {
    rpID: config.WEBAUTHN_RP_ID,
    rpName: 'Kustodia',
    origins: config.WEBAUTHN_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
  },
  billing: billingConfig(config),
  messenger: createMessenger(messengerConfig(config)),
  assistant: {
    engine: config.ANTHROPIC_API_KEY ? createClaudeEngine({ apiKey: config.ANTHROPIC_API_KEY, model: config.ASSISTANT_MODEL }) : null,
    dailyLimit: config.ASSISTANT_DAILY_LIMIT,
  },
  webhooksAllowPrivate: config.WEBHOOKS_ALLOW_PRIVATE,
  logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug', redact: ['req.headers.authorization', 'req.headers["x-jobs-token"]'] },
  jobsToken: config.JOBS_TOKEN,
  webDist: config.WEB_DIST_DIR ? path.resolve(config.WEB_DIST_DIR) : undefined,
});

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.API_PORT, host: config.API_HOST });
if (config.JOBS_IN_PROCESS) app.jobs.start();
