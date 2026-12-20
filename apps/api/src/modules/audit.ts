import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { auditLabel, type AuditEntry } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { paging } from './context';

// Nunca se guardan claves, llaves, fotos ni firmas.
const SECRET = /password|clave|dynamic|token|secret|signature|photo|logo|position|credential|^response$|challenge/i;
/** Peticiones que no cambian nada importante. */
const SKIP = /\/auth\/dynamic-code$|\/options$|\/kiosk\/identify$|\/assistant\/ask$|\/trackers\/ingest$|\/billing\/webhooks\//;

export function sanitize(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (Array.isArray(value)) {
    if (value.length > 50 || value.some((v) => typeof v === 'object')) return `${value.length} elementos`;
    return value.map((v) => sanitize(v, depth + 1));
  }
  if (value && typeof value === 'object') {
    if (depth > 2) return '…';
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k, v]) => !SECRET.test(k) && v !== null && v !== '')
        .map(([k, v]) => [k, sanitize(v, depth + 1)])
    );
  }
  return value;
}

/** Registra cada cambio exitoso con su autor. Se llama antes de registrar las rutas. */
export function auditHook(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || reply.statusCode >= 400) return payload;
    const route = req.routeOptions.url?.replace('/api/v1', '');
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!route || SKIP.test(route) || body.dryRun === true) return payload;
    try {
      let out: any = null;
      if (typeof payload === 'string') out = JSON.parse(payload || 'null');
      const a = actor(req, out);
      if (!a) return payload;
      const params = req.params as Record<string, string>;
      const platformOrg = route.startsWith('/platform/organizations/') ? params.id : null;
      const entity = params.id ?? out?.id ?? out?.loan?.id ?? null;
      await db.pool.query(
        `INSERT INTO audit_log (org_id, actor_kind, actor_id, actor_name, action, entity_id, data, ip, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [a.orgId || platformOrg, a.kind, a.id, a.name, `${req.method} ${route}`, entity, sanitize(body), req.ip, clock.now()]
      );
    } catch (err) {
      req.log.error({ err }, 'No se pudo guardar la auditoría'); // el cambio ya quedó hecho: no se le falla al usuario
    }
    return payload;
  });
}

function actor(req: FastifyRequest, out: any) {
  const u = req.user;
  if (u) {
    return { kind: u.kind === 'platform' ? 'plataforma' : (u.kind ?? 'usuario'), id: u.apiKeyId ?? u.sub, name: u.name, orgId: u.orgId };
  }
  // Entradas: la petición no trae sesión, pero la respuesta dice quién entró.
  if (out?.user && out?.org) return { kind: 'usuario', id: out.user.id, name: out.user.name, orgId: out.org.id };
  if (out?.admin) return { kind: 'plataforma', id: out.admin.id, name: out.admin.name, orgId: '' };
  return null;
}

export const toAudit = (r: any): AuditEntry => ({
  id: String(r.id),
  actorKind: r.actor_kind,
  actorName: r.actor_name,
  action: r.action,
  label: auditLabel(r.action),
  entityId: r.entity_id,
  data: r.data,
  ip: r.ip,
  at: r.at.toISOString(),
});

export async function auditRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/audit', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const q = paging.extend({ actorId: z.string().uuid().optional(), action: z.string().max(100).optional() }).parse(req.query);
    const where = `org_id = $1 AND ($2::uuid IS NULL OR actor_id = $2) AND ($3::text IS NULL OR action = $3)`;
    const params = [req.user.orgId, q.actorId ?? null, q.action ?? null];
    const [rows, total] = await Promise.all([
      db.pool.query(`SELECT * FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $4 OFFSET $5`, [...params, q.pageSize, (q.page - 1) * q.pageSize]),
      db.pool.query(`SELECT count(*)::int n FROM audit_log WHERE ${where}`, params),
    ]);
    return { items: rows.rows.map(toAudit), total: total.rows[0].n };
  });
}
