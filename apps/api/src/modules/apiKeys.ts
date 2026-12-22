import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ApiKey, ApiScope, UserRole } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES, type TokenClaims } from '../plugins/auth';
import { idParam } from './context';

export const KEY_PREFIX = 'kst_';
const hash = (key: string) => createHash('sha256').update(key).digest('hex');

/** Lo único que puede tocar una llave. Equipo, pagos, reglas, llaves y webhooks quedan solo para personas. */
const ALLOWED = /^\/api\/v1\/(assets|maintenance|incidents|borrowers|sanctions|loans|requests|reservations|calendar|categories|sites|transfers|metrics|reports|dashboard|events)(\/|$)/;
const ROLE: Record<ApiScope, UserRole> = { lectura: 'consulta', operacion: 'operador', gestion: 'admin' };
const RANK: UserRole[] = ['consulta', 'operador', 'admin', 'owner'];
const PER_MINUTE = 120;

export function createKeyAuth(db: Db, clock: Clock) {
  const hits = new Map<string, { minute: number; n: number }>();
  return async (key: string, route: string | undefined): Promise<TokenClaims> => {
    const { rows } = await db.pool.query(
      `SELECT k.id, k.name, k.scope, k.org_id, k.created_by, k.last_used_at, u.role
         FROM api_keys k JOIN users u ON u.id = k.created_by JOIN organizations o ON o.id = k.org_id
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.is_active AND o.is_active`,
      [hash(key)]
    );
    const k = rows[0];
    if (!k) throw new AppError('UNAUTHORIZED', 'Llave de API inválida o revocada.');
    const now = clock.now();
    const minute = Math.floor(now.getTime() / 60_000);
    const hit = hits.get(k.id);
    if (!hit || hit.minute !== minute) hits.set(k.id, { minute, n: 1 });
    else if (++hit.n > PER_MINUTE) throw new AppError('LOCKED', `Máximo ${PER_MINUTE} peticiones por minuto con cada llave.`, { retryAfterSeconds: 60 - Math.floor((now.getTime() / 1000) % 60) });
    if (!route || !ALLOWED.test(route)) throw new AppError('FORBIDDEN', 'Esta ruta no está disponible con llaves de API.');
    if (!k.last_used_at || now.getTime() - k.last_used_at.getTime() > 60_000) {
      await db.pool.query('UPDATE api_keys SET last_used_at = $2 WHERE id = $1', [k.id, now]);
    }
    // Una llave nunca puede más que la persona que la creó, aunque después le bajen el rol.
    const role = RANK[Math.min(RANK.indexOf(ROLE[k.scope as ApiScope]), RANK.indexOf(k.role))];
    return { sub: k.created_by, orgId: k.org_id, role, name: k.name, kind: 'api', apiKeyId: k.id };
  };
}
export type KeyAuth = ReturnType<typeof createKeyAuth>;

const toKey = (r: any): ApiKey => ({
  id: r.id, name: r.name, prefix: r.prefix, scope: r.scope, createdAt: r.created_at.toISOString(),
  createdByName: r.created_by_name ?? null, lastUsedAt: r.last_used_at?.toISOString() ?? null,
});

export async function apiKeyRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };

  app.get('/api-keys', manage, async (req) => {
    const { rows } = await db.pool.query(
      `SELECT k.*, u.name AS created_by_name FROM api_keys k JOIN users u ON u.id = k.created_by WHERE k.org_id = $1 AND k.revoked_at IS NULL ORDER BY k.created_at`,
      [req.user.orgId]
    );
    return { items: rows.map(toKey) };
  });

  app.post('/api-keys', manage, async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(2).max(80), scope: z.enum(['lectura', 'operacion', 'gestion']) }).parse(req.body);
    const n = (await db.pool.query('SELECT count(*) n FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL', [req.user.orgId])).rows[0].n;
    if (n >= 20) throw new AppError('CONFLICT', 'Puedes tener hasta 20 llaves activas.');
    const key = KEY_PREFIX + randomBytes(32).toString('base64url');
    const { rows } = await db.pool.query(
      'INSERT INTO api_keys (org_id, name, prefix, key_hash, scope, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [req.user.orgId, b.name, key.slice(0, 10), hash(key), b.scope, req.user.sub, clock.now()]
    );
    reply.code(201).header('cache-control', 'no-store');
    return { ...toKey(rows[0]), key }; // la llave completa solo se muestra aquí
  });

  app.delete('/api-keys/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('UPDATE api_keys SET revoked_at = $3 WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL', [id, req.user.orgId, clock.now()]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Llave no encontrada.');
    return reply.code(204).send();
  });
}
