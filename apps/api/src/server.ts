import pg from 'pg';
import { buildApp } from './app';
import { billingConfig, loadConfig, messengerConfig } from './config/env';
import { createDb } from './db/db';
import { createClaudeEngine } from './lib/assistant';
import { createMessenger } from './lib/messenger';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 15 });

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
  logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug', redact: ['req.headers.authorization'] },
});

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.API_PORT, host: config.API_HOST });
app.jobs.start();
