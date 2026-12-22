import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EVENT_VERSION, eventEntity, WEBHOOK_EVENTS, type DomainEvent, type WebhookEvent } from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { enqueueWebhooks } from './webhooks';

export interface NewDomainEvent {
  orgId: string;
  type: WebhookEvent;
  /** Id de la entidad principal (préstamo, solicitud, reserva, persona, incidencia o activo). */
  entityId: string;
  assetId?: string | null;
  borrowerId?: string | null;
  loanId?: string | null;
  actorId?: string | null;
  at: Date;
  data?: Record<string, unknown>;
}

/**
 * Único punto por donde sale un evento de negocio: queda en `domain_events` y en la cola de webhooks, dentro de la
 * transacción de quien lo origina (si el cambio se deshace, el evento también).
 */
export async function emitEvent(q: Queryable, e: NewDomainEvent) {
  const entity = eventEntity(e.type);
  const { rows } = await q.query(
    `INSERT INTO domain_events (org_id, type, version, entity, entity_id, asset_id, borrower_id, loan_id, actor_id, payload, occurred_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [e.orgId, e.type, EVENT_VERSION, entity, e.entityId, e.assetId ?? null, e.borrowerId ?? null, e.loanId ?? null, e.actorId ?? null, e.data ?? {}, e.at]
  );
  const id = `evt_${rows[0].id}`;
  await enqueueWebhooks(q, {
    orgId: e.orgId, event: e.type, eventId: id, entity, entityId: e.entityId, assetId: e.assetId, borrowerId: e.borrowerId, loanId: e.loanId, at: e.at, data: e.data,
  });
  return id;
}

const toEvent = (r: any): DomainEvent => ({
  id: `evt_${r.id}`,
  type: r.type,
  version: Number(r.version),
  entity: r.entity,
  entityId: r.entity_id,
  assetId: r.asset_id,
  borrowerId: r.borrower_id,
  loanId: r.loan_id,
  actorName: r.actor_name ?? null,
  payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
  occurredAt: new Date(r.occurred_at).toISOString(),
});

/** Quita los eventos de más de `days` días (se conservan 180). */
export const purgeDomainEvents = (db: Db, clock: Clock, days = 180) =>
  db.pool.query('DELETE FROM domain_events WHERE occurred_at < $1', [new Date(clock.now().getTime() - days * 86_400_000)]);

export async function domainEventRoutes(app: FastifyInstance, { db }: { db: Db }) {
  /** Qué eventos existen, con su descripción, entidad y versión. */
  app.get('/events/catalog', { preHandler: app.requireAuth(ROLES.read) }, async () => ({
    version: EVENT_VERSION,
    items: (Object.keys(WEBHOOK_EVENTS) as WebhookEvent[]).map((type) => ({ type, description: WEBHOOK_EVENTS[type], entity: eventEntity(type) })),
  }));

  /**
   * Eventos de la organización. Con `after` van en orden (para integraciones que leen en vez de recibir webhooks:
   * guarda `next` y pide `?after=next`); sin `after`, los más recientes primero.
   */
  app.get('/events', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const EVENTS = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];
    const cursor = z
      .string()
      .regex(/^(evt_)?\d+$/, 'Cursor inválido')
      .transform((v) => Number(v.replace('evt_', '')));
    const q = z
      .object({
        after: cursor.optional(),
        before: cursor.optional(),
        type: z.enum(EVENTS).optional(),
        entityId: z.string().max(36).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    const where = ['e.org_id = $1'];
    const params: unknown[] = [req.user.orgId];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.after !== undefined) add('e.id > ?', q.after);
    if (q.before !== undefined) add('e.id < ?', q.before);
    if (q.type) add('e.type = ?', q.type);
    if (q.entityId) add('e.entity_id = ?', q.entityId);
    const forward = q.after !== undefined;
    const { rows } = await db.pool.query(
      `SELECT e.*, u.name AS actor_name FROM domain_events e LEFT JOIN users u ON u.id = e.actor_id
        WHERE ${where.join(' AND ')} ORDER BY e.id ${forward ? 'ASC' : 'DESC'} LIMIT ${q.limit}`,
      params
    );
    // Cursor para seguir leyendo hacia adelante: el último entregado, o el más nuevo si se pidió lo reciente
    const top = forward ? rows[rows.length - 1]?.id : rows[0]?.id;
    return { items: rows.map(toEvent), next: top ? `evt_${top}` : q.after !== undefined ? `evt_${q.after}` : null };
  });
}
