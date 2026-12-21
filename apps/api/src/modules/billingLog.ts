import type { BillingChange } from '@kustodia/shared';
import type { Queryable } from '../db/db';

/** Registro comercial: quién cambió qué, cuándo, antes y después, y por qué. Solo se agrega. */
export interface BillingChangeInput {
  orgId: string | null;
  actorKind: 'plataforma' | 'usuario' | 'sistema' | 'pasarela';
  actorId?: string | null;
  actorName: string;
  action: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string | null;
  /** Si ya hay un registro con esta clave no se repite (una incidencia que llega varias veces). */
  dedupeKey?: string;
  at: Date;
}

export async function recordBillingChange(q: Queryable, c: BillingChangeInput) {
  await q.query(
    `INSERT ${c.dedupeKey ? 'IGNORE ' : ''}INTO billing_changes (org_id, actor_kind, actor_id, actor_name, action, old_values, new_values, reason, dedupe_key, at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [c.orgId, c.actorKind, c.actorId ?? null, c.actorName, c.action, c.before ?? {}, c.after ?? {}, c.reason ?? null, c.dedupeKey ?? null, c.at]
  );
}

export const toBillingChange = (r: any): BillingChange => ({
  id: String(r.id),
  orgId: r.org_id,
  orgName: r.org_name ?? null,
  actorKind: r.actor_kind,
  actorName: r.actor_name,
  action: r.action,
  before: r.old_values ?? {},
  after: r.new_values ?? {},
  reason: r.reason,
  at: new Date(r.at).toISOString(),
});
