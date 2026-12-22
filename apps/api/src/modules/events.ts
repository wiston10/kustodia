import type { AssetEventType } from '@kustodia/shared';
import type { Queryable } from '../db/db';
import { emitEvent } from './domainEvents';
import { webhookEvent } from './webhooks';

/** Agrega un evento al historial del activo (tabla de solo inserción) y lo emite como evento de dominio. */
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
    /** Entidad del evento de dominio, si no es el activo ni el préstamo (p. ej. la incidencia o la reserva). */
    entityId?: string;
  }
) {
  const at = e.at ?? new Date();
  await q.query(
    `INSERT INTO asset_events (org_id, asset_id, type, actor_id, borrower_id, loan_id, data, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.orgId, e.assetId, e.type, e.actorId ?? null, e.borrowerId ?? null, e.loanId ?? null, e.data ?? {}, at]
  );
  // El mismo hecho sale como evento de dominio (y por webhook): del préstamo si lo hay, si no del activo
  const type = webhookEvent(e.type);
  await emitEvent(q, {
    orgId: e.orgId, type, assetId: e.assetId, borrowerId: e.borrowerId, loanId: e.loanId, actorId: e.actorId, at, data: e.data,
    entityId: e.entityId ?? (type.startsWith('prestamo.') && e.loanId ? e.loanId : e.assetId),
  });
}
