import type { AssetEventType } from '@kustodia/shared';
import type { Queryable } from '../db/db';

/** Agrega un evento al historial del activo (tabla de solo inserción). */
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
  await q.query(
    `INSERT INTO asset_events (org_id, asset_id, type, actor_id, borrower_id, loan_id, data, at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.orgId, e.assetId, e.type, e.actorId ?? null, e.borrowerId ?? null, e.loanId ?? null, e.data ?? {}, e.at ?? new Date()]
  );
}
