import { createHmac, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EVENT_NAME, EVENT_VERSION, WEBHOOK_EVENTS, type AssetEventType, type WebhookDelivery, type WebhookEndpoint, type WebhookEvent } from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { checkUrl, safePost } from '../lib/safeRequest';
import { ROLES } from '../plugins/auth';
import { idParam } from './context';
import { emitEvent, purgeDomainEvents } from './domainEvents';

const MIN = 60_000;
/** Espera antes de cada reintento; al agotarlos el envío queda fallido. Cubre un día y medio de caída. */
const RETRY_MS = [1, 5, 30, 120, 360, 720, 1440].map((m) => m * MIN);
const MAX_FAILURES = 5;
const BATCH = 50;
const PARALLEL = 10;

/** Deja los envíos en la base dentro de la misma transacción del cambio: si el cambio se deshace, no se avisa. */
export async function enqueueWebhooks(
  q: Queryable,
  e: {
    orgId: string; event: WebhookEvent; eventId: string; entity: string; entityId: string; assetId?: string | null;
    borrowerId?: string | null; loanId?: string | null; at: Date; data?: Record<string, unknown>;
  }
) {
  await q.query(
    `INSERT INTO webhook_deliveries (endpoint_id, event, payload, next_at, created_at)
     SELECT w.id, $2, JSON_OBJECT('id', $3, 'evento', $2, 'version', $10, 'entidad', $11, 'entidadId', $12, 'fecha', $4, 'datos', JSON_OBJECT(
              'activo', CASE WHEN a.id IS NULL THEN NULL ELSE JSON_OBJECT('id', a.id, 'codigo', a.code, 'nombre', a.name) END,
              'persona', CASE WHEN b.id IS NULL THEN NULL ELSE JSON_OBJECT('id', b.id, 'codigo', b.code, 'nombre', b.full_name) END,
              'prestamoId', $7, 'detalle', JSON_EXTRACT($8, '$'))), $9, $9
       FROM webhook_endpoints w LEFT JOIN assets a ON a.id = $5 LEFT JOIN borrowers b ON b.id = $6
      WHERE w.org_id = $1 AND w.is_active AND JSON_CONTAINS(w.events, JSON_QUOTE($2))`,
    [e.orgId, e.event, e.eventId, e.at.toISOString(), e.assetId ?? null, e.borrowerId ?? null, e.loanId ?? null, e.data ?? {}, e.at, EVENT_VERSION, e.entity, e.entityId]
  );
}
export const webhookEvent = (type: AssetEventType) => EVENT_NAME[type];

export const signature = (secret: string, seconds: number, body: string) =>
  `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;

export function createWebhookSender(db: Db, clock: Clock, allowPrivate: boolean) {
  async function post(url: string, secret: string, id: string, event: string, payload: unknown) {
    const body = JSON.stringify(payload);
    const seconds = Math.floor(clock.now().getTime() / 1000);
    return safePost(
      url,
      body,
      {
        'content-type': 'application/json',
        'user-agent': 'Kustodia-Webhooks/1',
        'x-kustodia-evento': event,
        'x-kustodia-entrega': id,
        'x-kustodia-signature': signature(secret, seconds, body),
      },
      { allowPrivate }
    );
  }

  async function deliver(d: any) {
    let status: number | null = null;
    let error: string | null = null;
    try {
      status = await post(d.url, d.secret, d.id, d.event, d.payload);
      if (status < 200 || status > 299) error = `Respondió ${status}.`;
    } catch (e) {
      error = (e as Error).message.slice(0, 300);
    }
    const now = clock.now();
    if (!error) {
      await db.pool.query(
        `UPDATE webhook_deliveries SET status = 'entregado', attempts = attempts + 1, response_status = $2, error = NULL, delivered_at = $3 WHERE id = $1`,
        [d.id, status, now]
      );
      await db.pool.query('UPDATE webhook_endpoints SET failures = 0 WHERE id = $1 AND failures > 0', [d.endpoint_id]);
      return;
    }
    const wait = RETRY_MS[d.attempts];
    await db.pool.query(
      `UPDATE webhook_deliveries SET status = $2, attempts = attempts + 1, response_status = $3, error = $4, next_at = coalesce($5, next_at) WHERE id = $1`,
      [d.id, wait ? 'pendiente' : 'fallido', status, error, wait ? new Date(now.getTime() + wait) : null]
    );
    if (!wait) {
      await db.pool.query(// MySQL asigna de izquierda a derecha: is_active se calcula antes de sumar el fallo
      'UPDATE webhook_endpoints SET is_active = is_active AND failures + 1 < $2, failures = failures + 1 WHERE id = $1', [d.endpoint_id, MAX_FAILURES]);
    }
  }

  async function run() {
    const now = clock.now();
    // Préstamos recién vencidos: se marcan todos, haya o no webhooks, para no avisar atrasados al crear uno.
    await db.tx(async (c) => {
      const { rows } = await c.query(
        'SELECT id, org_id, asset_id, borrower_id, due_at FROM loans WHERE returned_at IS NULL AND overdue_event_at IS NULL AND due_at < $1 LIMIT 500 FOR UPDATE SKIP LOCKED',
        [now]
      );
      if (rows.length) await c.query('UPDATE loans SET overdue_event_at = $1 WHERE id = ANY($2)', [now, rows.map((r) => r.id)]);
      for (const l of rows) {
        await emitEvent(c, {
          orgId: l.org_id, type: 'prestamo.vencido', entityId: l.id, assetId: l.asset_id, borrowerId: l.borrower_id, loanId: l.id, at: now, data: { vencio: l.due_at.toISOString() },
        });
      }
    });
    const { rows } = await db.pool.query(
      `SELECT d.*, w.url, w.secret FROM webhook_deliveries d JOIN webhook_endpoints w ON w.id = d.endpoint_id
        WHERE d.status = 'pendiente' AND d.next_at <= $1 AND w.is_active ORDER BY d.next_at LIMIT $2`,
      [now, BATCH]
    );
    for (let i = 0; i < rows.length; i += PARALLEL) await Promise.all(rows.slice(i, i + PARALLEL).map(deliver));
    await db.pool.query(`DELETE FROM webhook_deliveries WHERE created_at < $1`, [new Date(now.getTime() - 30 * 1440 * MIN)]);
    await purgeDomainEvents(db, clock);
  }
  return { run, post };
}
export type WebhookSender = ReturnType<typeof createWebhookSender>;

const toEndpoint = (r: any): WebhookEndpoint => ({ id: r.id, url: r.url, events: r.events, isActive: r.is_active, createdAt: r.created_at.toISOString() });

export async function webhookRoutes(app: FastifyInstance, { db, clock, sender, allowPrivate }: { db: Db; clock: Clock; sender: WebhookSender; allowPrivate: boolean }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const EVENTS = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];
  const url = z
    .string()
    .trim()
    .max(500)
    .superRefine((v, c) => {
      const problem = checkUrl(v, allowPrivate);
      if (problem) c.addIssue({ code: 'custom', message: problem });
    });
  const bodySchema = z.object({ url, events: z.array(z.enum(EVENTS)).min(1).transform((e) => [...new Set(e)]) });
  const find = async (id: string, orgId: string) => {
    const w = (await db.pool.query('SELECT * FROM webhook_endpoints WHERE id = $1 AND org_id = $2', [id, orgId])).rows[0];
    if (!w) throw new AppError('NOT_FOUND', 'Webhook no encontrado.');
    return w;
  };

  app.get('/webhooks', manage, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM webhook_endpoints WHERE org_id = $1 ORDER BY created_at', [req.user.orgId]);
    return { items: rows.map(toEndpoint) };
  });

  app.post('/webhooks', manage, async (req, reply) => {
    const b = bodySchema.parse(req.body);
    const n = (await db.pool.query('SELECT count(*) n FROM webhook_endpoints WHERE org_id = $1', [req.user.orgId])).rows[0].n;
    if (n >= 10) throw new AppError('CONFLICT', 'Puedes tener hasta 10 webhooks.');
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const { rows } = await db.pool.query(
      'INSERT INTO webhook_endpoints (org_id, url, events, secret, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [req.user.orgId, b.url, b.events, secret, req.user.sub, clock.now()]
    );
    reply.code(201);
    return { ...toEndpoint(rows[0]), secret }; // solo se muestra aquí
  });

  app.patch('/webhooks/:id', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = bodySchema.extend({ isActive: z.boolean() }).partial().parse(req.body);
    await find(id, req.user.orgId);
    const { rows } = await db.pool.query(
      `UPDATE webhook_endpoints SET url = coalesce($2, url), events = coalesce($3, events), is_active = coalesce($4, is_active),
              failures = CASE WHEN $4 THEN 0 ELSE failures END WHERE id = $1 RETURNING *`,
      [id, b.url ?? null, b.events ?? null, b.isActive ?? null]
    );
    return toEndpoint(rows[0]);
  });

  app.delete('/webhooks/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await find(id, req.user.orgId);
    await db.pool.query('DELETE FROM webhook_endpoints WHERE id = $1', [id]);
    return reply.code(204).send();
  });

  app.post('/webhooks/:id/test', { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = idParam.parse(req.params);
    const w = await find(id, req.user.orgId);
    const key = `prueba_${randomBytes(6).toString('hex')}`;
    try {
      const status = await sender.post(w.url, w.secret, key, 'prueba', { id: key, evento: 'prueba', fecha: clock.now().toISOString(), datos: {} });
      return { ok: status >= 200 && status < 300, status, message: `Tu servidor respondió ${status}.` };
    } catch (e) {
      return { ok: false, status: null, message: `No se pudo entregar: ${(e as Error).message}` };
    }
  });

  app.get('/webhooks/:id/deliveries', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    await find(id, req.user.orgId);
    const { rows } = await db.pool.query('SELECT * FROM webhook_deliveries WHERE endpoint_id = $1 ORDER BY created_at DESC LIMIT 20', [id]);
    const items: WebhookDelivery[] = rows.map((r) => ({
      id: r.id, event: r.event, status: r.status, attempts: r.attempts, responseStatus: r.response_status, error: r.error,
      createdAt: r.created_at.toISOString(), nextAt: r.status === 'pendiente' ? r.next_at.toISOString() : null,
    }));
    return { items };
  });
}
