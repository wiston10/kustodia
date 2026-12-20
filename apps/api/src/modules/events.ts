import type { AssetEventType } from '@kustodia/shared';
import type { Queryable } from '../db/db';
import { enqueueWebhooks, webhookEvent } from './webhooks';

/** Agrega un evento al historial del activo (tabla de solo inserción) y lo deja listo para los webhooks. */
export async function addEvent(
  q: Queryable,
  e: {
    orgId: string;
    assetId: string;
    type: AssetEventType;
    actorId?: string | null;
    borrowerId?: string | null;
    loanId?: string | null;
    at?: Date;
    data?: Record<string, unknown>;
  }
) {
  const at = e.at ?? new Date();
  const { rows } = await q.query(
    `INSERT INTO asset_events (org_id, asset_id, type, actor_id, borrower_id, loan_id, data, at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [e.orgId, e.assetId, e.type, e.actorId ?? null, e.borrowerId ?? null, e.loanId ?? null, e.data ?? {}, at]
  );
  await enqueueWebhooks(q, { ...e, event: webhookEvent(e.type), eventId: `evt_${rows[0].id}`, at });
}
