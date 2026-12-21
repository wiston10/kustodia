import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DoorResult, Locker, LockerOpening } from '@kustodia/shared';
import { isUniqueViolation, type Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { checkUrl } from '../lib/safeRequest';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam } from './context';
import { resolveSite } from './sites';
import type { WebhookSender } from './webhooks';

/** Abre una puerta o lanza un error. Cada tipo de locker implementa esto. */
export type LockerDriver = (o: { locker: any; door: number; openingId: string; reason: string }) => Promise<void>;

export function createLockers(db: Db, clock: Clock, sender: WebhookSender) {
  const drivers: Record<Locker['driver'], LockerDriver> = {
    simulado: async () => {},
    // Orden firmada igual que los webhooks: el controlador del locker la verifica y abre
    http: async ({ locker, door, openingId, reason }) => {
      const status = await sender.post(locker.url, locker.secret, openingId, 'locker.abrir', { id: openingId, evento: 'locker.abrir', fecha: clock.now().toISOString(), datos: { lockerId: locker.id, puerta: door, motivo: reason } });
      if (status < 200 || status > 299) throw new Error(`El locker respondió ${status}.`);
    },
  };

  async function doorOf(orgId: string, assetId: string) {
    return (await db.pool.query('SELECT l.*, d.id AS door_id, d.number, s.name AS site_name FROM locker_doors d JOIN lockers l ON l.id = d.locker_id JOIN sites s ON s.id = l.site_id WHERE d.asset_id = $1 AND l.org_id = $2', [assetId, orgId])).rows[0];
  }

  /** Queda registrada antes de abrir: si algo falla a la mitad, se sabe que se intentó. */
  async function open(door: any, o: { reason: LockerOpening['reason']; assetId?: string | null; borrowerId?: string | null; userId?: string | null; kioskId?: string | null }): Promise<DoorResult> {
    const { rows } = await db.pool.query(
      'INSERT INTO locker_openings (org_id, door_id, asset_id, borrower_id, user_id, kiosk_id, reason, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [door.org_id, door.door_id, o.assetId ?? null, o.borrowerId ?? null, o.userId ?? null, o.kioskId ?? null, o.reason, clock.now()]
    );
    let error: string | null = null;
    try {
      await drivers[door.driver as Locker['driver']]({ locker: door, door: door.number, openingId: rows[0].id, reason: o.reason });
    } catch (e) {
      error = (e as Error).message.slice(0, 300);
    }
    await db.pool.query('UPDATE locker_openings SET ok = $2, error = $3 WHERE id = $1', [rows[0].id, !error, error]);
    return { locker: door.name, door: door.number, opened: !error };
  }
  return { doorOf, open };
}
export type LockerService = ReturnType<typeof createLockers>;

export async function lockerRoutes(app: FastifyInstance, { db, lockers, allowPrivate }: { db: Db; lockers: LockerService; allowPrivate: boolean }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const operate = { preHandler: app.requireAuth(ROLES.operate) };

  async function list(orgId: string, id?: string): Promise<Locker[]> {
    const { rows } = await db.pool.query(
      `SELECT l.*, s.name AS site_name, d.id AS door_id, d.number, d.asset_id, a.name AS asset_name, a.code AS asset_code, a.status FROM lockers l
         JOIN sites s ON s.id = l.site_id LEFT JOIN locker_doors d ON d.locker_id = l.id LEFT JOIN assets a ON a.id = d.asset_id
        WHERE l.org_id = $1 AND ($2 IS NULL OR l.id = $2) ORDER BY l.name, d.number`,
      [orgId, id ?? null]
    );
    const by = new Map<string, Locker>();
    for (const r of rows) {
      if (!by.has(r.id)) by.set(r.id, { id: r.id, name: r.name, siteId: r.site_id, siteName: r.site_name, driver: r.driver, url: r.url, doors: [] });
      if (r.door_id) by.get(r.id)!.doors.push({ id: r.door_id, number: r.number, assetId: r.asset_id, assetName: r.asset_name, assetCode: r.asset_code, full: Boolean(r.asset_id) && r.status !== 'prestado' });
    }
    return [...by.values()];
  }
  app.get('/lockers', operate, async (req) => ({ items: await list(req.user.orgId) }));

  app.post('/lockers', manage, async (req, reply) => {
    const b = z
      .object({ name: z.string().trim().min(2).max(80), siteId: z.string().uuid().optional(), doors: z.number().int().min(1).max(100), driver: z.enum(['simulado', 'http']), url: z.string().trim().max(500).optional() })
      .parse(req.body);
    if (b.driver === 'http') {
      const problem = checkUrl(b.url ?? '', allowPrivate);
      if (problem) throw new AppError('BAD_REQUEST', problem);
    }
    const siteId = await resolveSite(db.pool, ctxOf(req), b.siteId);
    const secret = b.driver === 'http' ? `lksec_${randomBytes(24).toString('base64url')}` : null;
    try {
      const id = await db.tx(async (c) => {
        const l = (await c.query('INSERT INTO lockers (org_id, site_id, name, driver, url, secret) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [req.user.orgId, siteId, b.name, b.driver, b.driver === 'http' ? b.url : null, secret])).rows[0];
        const numbers = Array.from({ length: b.doors }, (_, i) => i + 1);
        await c.query(`INSERT INTO locker_doors (locker_id, number) VALUES ${numbers.map((n) => `($1, ${n})`).join(', ')}`, [l.id]);
        return l.id as string;
      });
      reply.code(201);
      return { locker: (await list(req.user.orgId, id))[0], secret };
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ya hay un locker con ese nombre.');
      throw e;
    }
  });

  app.delete('/lockers/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('DELETE FROM lockers WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Locker no encontrado.');
    return reply.code(204).send();
  });

  const door = async (id: string, orgId: string) => {
    const d = (await db.pool.query('SELECT l.*, d.id AS door_id, d.number, d.asset_id FROM locker_doors d JOIN lockers l ON l.id = d.locker_id WHERE d.id = $1 AND l.org_id = $2', [id, orgId])).rows[0];
    if (!d) throw new AppError('NOT_FOUND', 'Puerta no encontrada.');
    return d;
  };
  app.patch('/lockers/doors/:id', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const { assetId } = z.object({ assetId: z.string().uuid().nullable() }).parse(req.body);
    const d = await door(id, req.user.orgId);
    if (assetId) {
      const a = (await db.pool.query(`SELECT site_id FROM assets WHERE id = $1 AND org_id = $2 AND status <> 'baja'`, [assetId, req.user.orgId])).rows[0];
      if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      if (a.site_id !== d.site_id) throw new AppError('CONFLICT', 'El activo está en otra sede. Trasládalo antes de ponerlo en este locker.');
    }
    try {
      await db.pool.query('UPDATE locker_doors SET asset_id = $2 WHERE id = $1', [id, assetId]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'Ese activo ya está en otra puerta.');
      throw e;
    }
    return { ok: true };
  });
  app.post('/lockers/doors/:id/open', operate, async (req) => {
    const d = await door(idParam.parse(req.params).id, req.user.orgId);
    return lockers.open(d, { reason: 'manual', assetId: d.asset_id, userId: req.user.sub });
  });

  app.get('/lockers/openings', operate, async (req): Promise<{ items: LockerOpening[] }> => {
    const { rows } = await db.pool.query(
      `SELECT o.*, l.name AS locker_name, d.number, a.name AS asset_name, coalesce(b.full_name, u.name) AS who FROM locker_openings o
         JOIN locker_doors d ON d.id = o.door_id JOIN lockers l ON l.id = d.locker_id LEFT JOIN assets a ON a.id = o.asset_id
         LEFT JOIN borrowers b ON b.id = o.borrower_id LEFT JOIN users u ON u.id = o.user_id WHERE o.org_id = $1 ORDER BY o.at DESC, o.seq DESC LIMIT 50`,
      [req.user.orgId]
    );
    return { items: rows.map((r) => ({ id: r.id, lockerName: r.locker_name, door: r.number, reason: r.reason, who: r.who, assetName: r.asset_name, ok: r.ok, error: r.error, at: r.at.toISOString() })) };
  });
}
