import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isOutside, resolveLocation, type AssetPosition, type GeoPoint, type Tracker, type Zone } from '@kustodia/shared';
import { isUniqueViolation, type Db, type Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { idParam } from './context';
import { addEvent } from './events';
import type { Notifier } from './notifications';

const PREFIX = 'trk_';
const MAX_AGE_MS = 7 * 86_400_000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const pointBody = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(1_000_000).nullish().transform((a) => (a == null ? null : Math.round(a))),
});

type Source = AssetPosition['source'];
const toZone = (z: any): Zone => ({ id: z.id, name: z.name, lat: z.lat, lng: z.lng, radiusM: z.radius_m });

/**
 * Guarda una posición y actualiza si el activo está fuera de las zonas. Devuelve true si acaba de salir.
 * Las posiciones atrasadas se guardan, pero no cambian el estado.
 */
export async function recordPosition(c: Queryable, p: { orgId: string; assetId: string; loanId?: string | null; source: Source; point: GeoPoint; at: Date }): Promise<boolean> {
  const a = (
    await c.query(
      `SELECT a.outside_since, (SELECT max(at) FROM positions WHERE asset_id = a.id) AS last,
              l.id AS loan_id, l.borrower_id FROM assets a LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL WHERE a.id = $1 FOR UPDATE`,
      [p.assetId]
    )
  ).rows[0];
  const zones = (await c.query('SELECT * FROM zones WHERE org_id = $1', [p.orgId])).rows.map(toZone);
  const outside = isOutside(p.point, zones);
  const loanId = p.loanId ?? a.loan_id;
  await c.query('INSERT INTO positions (org_id, asset_id, loan_id, source, lat, lng, accuracy_m, outside, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
    p.orgId, p.assetId, loanId, p.source, p.point.lat, p.point.lng, p.point.accuracy ?? null, outside, p.at,
  ]);
  if (outside === null || (a.last && a.last > p.at) || outside === Boolean(a.outside_since)) return false;
  await c.query('UPDATE assets SET outside_since = $2 WHERE id = $1', [p.assetId, outside ? p.at : null]);
  await addEvent(c, {
    orgId: p.orgId, assetId: p.assetId, type: outside ? 'SALIO_DE_ZONA' : 'VOLVIO_A_ZONA', loanId, borrowerId: a.borrower_id, at: p.at,
    data: { lat: p.point.lat, lng: p.point.lng, ...(p.source === 'simulado' ? { simulado: true } : {}) },
  });
  return outside;
}

/** Borra las posiciones viejas: saber dónde estuvo alguien hace meses no le sirve a nadie. */
export async function purgePositions(q: Queryable, now: Date) {
  await q.query(
    `DELETE p FROM positions p JOIN organizations o ON o.id = p.org_id WHERE p.at < $1 - INTERVAL (coalesce(CAST((JSON_VALUE(o.location, '$.retentionDays')) AS SIGNED), 30)) DAY`,
    [now]
  );
}

export async function locationRoutes(app: FastifyInstance, { db, clock, notifier }: { db: Db; clock: Clock; notifier: Notifier }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const read = { preHandler: app.requireAuth(ROLES.operate) };
  const save = async (p: Parameters<typeof recordPosition>[1]) => {
    const left = await db.tx((c) => recordPosition(c, p));
    if (left) await notifier.zoneExit(p.assetId, p.at);
    return left;
  };

  app.get('/location/settings', read, async (req) => resolveLocation((await db.pool.query('SELECT location FROM organizations WHERE id = $1', [req.user.orgId])).rows[0].location));
  app.patch('/location/settings', manage, async (req) => {
    const patch = z.object({ captureOnLoan: z.boolean(), alertEmail: z.boolean(), retentionDays: z.number().int().min(1).max(365) }).partial().parse(req.body);
    return resolveLocation((await db.pool.query('UPDATE organizations SET location = JSON_MERGE_PATCH(location, $2) WHERE id = $1 RETURNING location', [req.user.orgId, patch])).rows[0].location);
  });

  /** Última posición de cada activo. */
  app.get('/location/assets', read, async (req): Promise<{ items: AssetPosition[] }> => {
    const { rows } = await db.pool.query(
      `SELECT a.id, a.name, a.code, a.outside_since, p.*, b.full_name AS holder FROM assets a
         JOIN (SELECT asset_id, lat, lng, accuracy_m, source, at, ROW_NUMBER() OVER (PARTITION BY asset_id ORDER BY at DESC, id DESC) rn
                 FROM positions WHERE org_id = $1) p ON p.asset_id = a.id AND p.rn = 1
         LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL LEFT JOIN borrowers b ON b.id = l.borrower_id
        WHERE a.org_id = $1 AND a.status <> 'baja' ORDER BY (a.outside_since IS NULL), p.at DESC LIMIT 500`,
      [req.user.orgId]
    );
    return {
      items: rows.map((r) => ({
        assetId: r.id, assetName: r.name, assetCode: r.code, holder: r.holder, lat: r.lat, lng: r.lng, accuracy: r.accuracy_m, source: r.source,
        outsideSince: r.outside_since?.toISOString() ?? null, at: r.at.toISOString(),
      })),
    };
  });

  // --- Zonas
  const zoneBody = z.object({ name: z.string().trim().min(2).max(80), lat: pointBody.shape.lat, lng: pointBody.shape.lng, radiusM: z.number().int().min(30).max(100_000) });
  app.get('/zones', read, async (req) => ({ items: (await db.pool.query('SELECT * FROM zones WHERE org_id = $1 ORDER BY name', [req.user.orgId])).rows.map(toZone) }));
  app.post('/zones', manage, async (req, reply) => {
    const b = zoneBody.parse(req.body);
    try {
      const { rows } = await db.pool.query('INSERT INTO zones (org_id, name, lat, lng, radius_m) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.user.orgId, b.name, b.lat, b.lng, b.radiusM]);
      reply.code(201);
      return toZone(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya hay una zona con ese nombre.');
      throw e;
    }
  });
  app.delete('/zones/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('DELETE FROM zones WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Zona no encontrada.');
    // Sin zonas nada puede estar fuera
    await db.pool.query('UPDATE assets SET outside_since = NULL WHERE org_id = $1 AND NOT EXISTS (SELECT 1 FROM zones WHERE org_id = $1)', [req.user.orgId]);
    return reply.code(204).send();
  });

  // --- Rastreadores
  const toTracker = (t: any): Tracker => ({ id: t.id, assetId: t.asset_id, assetName: t.name, assetCode: t.code, kind: t.kind, battery: t.battery, lastSeenAt: t.last_seen_at?.toISOString() ?? null });
  const TRACKER = 'SELECT t.*, a.name, a.code FROM trackers t JOIN assets a ON a.id = t.asset_id';
  app.get('/trackers', read, async (req) => ({ items: (await db.pool.query(`${TRACKER} WHERE t.org_id = $1 ORDER BY a.name`, [req.user.orgId])).rows.map(toTracker) }));
  app.post('/trackers', manage, async (req, reply) => {
    const b = z.object({ assetId: z.string().uuid(), kind: z.enum(['gps', 'bluetooth', 'simulado']) }).parse(req.body);
    const a = await db.pool.query(`SELECT 1 FROM assets WHERE id = $1 AND org_id = $2 AND status <> 'baja'`, [b.assetId, req.user.orgId]);
    if (!a.rowCount) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
    const token = b.kind === 'simulado' ? null : PREFIX + randomBytes(24).toString('base64url');
    try {
      const { rows } = await db.pool.query('INSERT INTO trackers (org_id, asset_id, kind, token_hash) VALUES ($1,$2,$3,$4) RETURNING id', [req.user.orgId, b.assetId, b.kind, token && sha(token)]);
      reply.code(201);
      return { tracker: toTracker((await db.pool.query(`${TRACKER} WHERE t.id = $1`, [rows[0].id])).rows[0]), token };
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ese activo ya tiene un rastreador.');
      throw e;
    }
  });
  app.delete('/trackers/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('DELETE FROM trackers WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Rastreador no encontrado.');
    return reply.code(204).send();
  });

  /** Solo simulados: pone el activo dentro o fuera para probar los avisos sin hardware. */
  app.post('/trackers/:id/simulate', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const { outside } = z.object({ outside: z.boolean() }).parse(req.body);
    const t = (await db.pool.query('SELECT * FROM trackers WHERE id = $1 AND org_id = $2', [id, req.user.orgId])).rows[0];
    if (!t) throw new AppError('NOT_FOUND', 'Rastreador no encontrado.');
    if (t.kind !== 'simulado') throw new AppError('CONFLICT', 'Solo se puede mover un rastreador simulado.');
    const zones = (await db.pool.query('SELECT * FROM zones WHERE org_id = $1 ORDER BY created_at', [req.user.orgId])).rows;
    if (!zones[0]) throw new AppError('CONFLICT', 'Crea primero una zona.');
    // Al norte de la más norteña, lejos de todas
    const north = Math.max(...zones.map((x) => x.lat + (x.radius_m * 3 + 500) / 111_000));
    const point = outside ? { lat: Math.min(north, 89), lng: zones[0].lng, accuracy: 10 } : { lat: zones[0].lat, lng: zones[0].lng, accuracy: 10 };
    const at = clock.now();
    await db.pool.query('UPDATE trackers SET last_seen_at = $2, battery = 80 WHERE id = $1', [id, at]);
    return { left: await save({ orgId: req.user.orgId, assetId: t.asset_id, source: 'simulado', point, at }) };
  });

  /** Aquí reportan los rastreadores o la plataforma del fabricante, con el token del rastreador. */
  app.post('/trackers/ingest', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const t = token.startsWith(PREFIX)
      ? (await db.pool.query(`SELECT t.* FROM trackers t JOIN organizations o ON o.id = t.org_id JOIN assets a ON a.id = t.asset_id WHERE t.token_hash = $1 AND o.is_active AND a.status <> 'baja'`, [sha(token)])).rows[0]
      : null;
    if (!t) throw new AppError('UNAUTHORIZED', 'Token de rastreador inválido.');
    const b = pointBody.extend({ battery: z.number().min(0).max(100).nullish(), at: z.string().datetime({ offset: true }).optional() }).parse(req.body);
    const now = clock.now();
    const at = b.at ? new Date(b.at) : now;
    if (at.getTime() > now.getTime() + 300_000 || now.getTime() - at.getTime() > MAX_AGE_MS) throw new AppError('BAD_REQUEST', 'La fecha está en el futuro o tiene más de 7 días.');
    await db.pool.query('UPDATE trackers SET last_seen_at = greatest(coalesce(last_seen_at, $2), $2), battery = coalesce($3, battery) WHERE id = $1', [t.id, at, b.battery == null ? null : Math.round(b.battery)]);
    await save({ orgId: t.org_id, assetId: t.asset_id, source: 'rastreador', point: b, at: at > now ? now : at });
    return { ok: true };
  });
}
