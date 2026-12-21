import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { buildApp, type AppDeps } from '../src/app';
import { createDb, createPool } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { syncAssetLimits } from '../src/modules/planService';
import type { Plan } from '@kustodia/shared';

/**
 * Cada archivo de tests crea una base de datos nueva en el MySQL / MariaDB de pruebas, aplica las
 * migraciones reales y la borra al terminar. Requiere TEST_DATABASE_URL (usuario que pueda crear bases).
 */
const ADMIN_URL = process.env.TEST_DATABASE_URL;
const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations');
export const hasDb = Boolean(ADMIN_URL);

export function testClock(start = new Date('2026-12-16T15:00:00Z')) {
  let current = start;
  return {
    now: () => current,
    set: (d: Date) => (current = d),
    advanceHours: (h: number) => (current = new Date(current.getTime() + h * 3_600_000)),
  };
}

export async function setupTestApp(clock = testClock(), extra: Partial<Omit<AppDeps, 'db' | 'clock'>> = {}) {
  if (!ADMIN_URL) throw new Error('Define TEST_DATABASE_URL para correr los tests de la API');
  const name = `kustodia_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = await mysql.createConnection({ uri: ADMIN_URL });
  await admin.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  await migrate(url.toString(), MIGRATIONS, () => {});
  const pool = createPool(url.toString(), 10);
  const app = await buildApp({
    db: createDb(pool),
    jwtSecret: 'secreto-de-pruebas-solo-para-tests-0123456789',
    bcryptRounds: 4,
    loginMaxAttempts: 3,
    clock,
    requireDynamicCode: false,
    ...extra,
  });

  async function teardown() {
    await app.close();
    await pool.end();
    const a = await mysql.createConnection({ uri: ADMIN_URL });
    await a.query(`DROP DATABASE IF EXISTS ${name}`);
    await a.end();
  }

  type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
  const call = async (method: Method, url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };

  return { app, pool, clock, call, teardown };
}

export type TestApp = Awaited<ReturnType<typeof setupTestApp>>;

/**
 * Registra una organización y devuelve el token del dueño. Por defecto la deja en Empresarial (todas las
 * secciones) para que cada archivo pruebe su función; las pruebas de planes piden 'gratis' u otro plan.
 */
export async function registerOrg(
  t: TestApp,
  name = 'Colegio Demo',
  sector = 'educacion',
  email = `dueno-${Math.random().toString(36).slice(2, 7)}@demo.co`,
  plan: Plan = 'empresarial'
) {
  const r = await t.call('POST', '/auth/register', undefined, {
    organizationName: name,
    sector,
    name: 'Dueña Demo',
    email,
    password: 'ClaveSegura1',
  });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (plan !== 'gratis') await setTestPlan(t, r.body.org.id, plan);
  return { token: r.body.token as string, org: r.body.org, user: r.body.user, email };
}

export const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP////////////////////////////////////////////////////////////////////////////////////8=';

/** Cambia el plan de una organización como lo haría un pago aprobado sin vencimiento. */
export async function setTestPlan(t: TestApp, orgId: string, plan: Plan) {
  await t.pool.query(
    `UPDATE organizations SET plan = $1, billing_status = $2, plan_until = NULL WHERE id = $3`,
    [plan, plan === 'gratis' ? 'ninguna' : 'activa', orgId]
  );
  await syncAssetLimits(t.pool, t.clock.now(), orgId);
}
