import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  defaultIncidentSeverity,
  incidentCode,
  incidentDueAt,
  INCIDENT_KIND_LABEL,
  INCIDENT_KINDS,
  INCIDENT_SEVERITIES,
  INCIDENT_SEVERITY_LABEL,
  INCIDENT_STATUS_LABEL,
  isIncidentClosed,
  isIncidentLate,
  normalizeCode,
  type Incident,
  type IncidentKind,
  type IncidentNote,
  type IncidentSeverity,
  type IncidentStatus,
} from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { openMaintenance } from './assets';
import { ctxOf, idParam, optText, paging, type Ctx } from './context';
import { emitEvent } from './domainEvents';
import { addEvent } from './events';
import { PHOTO } from './loans';
import type { Notifier } from './notifications';

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const KIND = z.enum(INCIDENT_KINDS);
const SEVERITY = z.enum(INCIDENT_SEVERITIES);

const SELECT = `
  SELECT i.*, a.code AS asset_code, a.name AS asset_name, a.status AS asset_status, b.full_name AS borrower_name, u.name AS assigned_name, o.name AS opened_by_name
    FROM incidents i
    JOIN assets a ON a.id = i.asset_id
    LEFT JOIN borrowers b ON b.id = i.borrower_id
    LEFT JOIN users u ON u.id = i.assigned_to
    LEFT JOIN users o ON o.id = i.opened_by`;

export const toIncident = (r: any, now: Date): Incident => {
  const base = {
    status: r.status as IncidentStatus,
    dueAt: iso(r.due_at)!,
  };
  return {
    id: r.id,
    number: Number(r.number),
    code: incidentCode(Number(r.number)),
    assetId: r.asset_id,
    assetCode: r.asset_code,
    assetName: r.asset_name,
    assetStatus: r.asset_status,
    loanId: r.loan_id,
    borrowerId: r.borrower_id,
    borrowerName: r.borrower_name ?? null,
    requestId: r.request_id,
    maintenanceId: r.maintenance_id,
    kind: r.kind,
    severity: r.severity,
    status: base.status,
    title: r.title,
    description: r.description,
    photos: r.photos ?? [],
    assignedTo: r.assigned_to,
    assignedName: r.assigned_name ?? null,
    dueAt: base.dueAt,
    late: isIncidentLate(base, now),
    openedBy: r.opened_by,
    openedByName: r.opened_by_name ?? null,
    openedAt: iso(r.opened_at)!,
    closedAt: iso(r.closed_at),
    resolution: r.resolution,
    borrowerCharge: r.borrower_charge === null || r.borrower_charge === undefined ? null : Number(r.borrower_charge),
  };
};

/** Solo alguien activo del equipo que pueda operar (no «consulta») puede quedar a cargo. */
async function checkAssignee(c: Queryable, orgId: string, userId: string) {
  const u = (await c.query(`SELECT id FROM users WHERE id = $1 AND org_id = $2 AND is_active AND role <> 'consulta'`, [userId, orgId])).rows[0];
  if (!u) throw new AppError('BAD_REQUEST', 'La persona a cargo debe ser alguien activo del equipo que pueda operar.');
}

const addNote = (c: Queryable, orgId: string, incidentId: string, authorId: string | null, kind: 'nota' | 'cambio', body: string, at: Date) =>
  c.query('INSERT INTO incident_notes (org_id, incident_id, author_id, kind, body, at) VALUES ($1,$2,$3,$4,$5,$6)', [orgId, incidentId, authorId, kind, body, at]);

export interface NewIncident {
  assetId: string;
  kind: IncidentKind;
  severity?: IncidentSeverity;
  title: string;
  description?: string | null;
  photos?: string[];
  loanId?: string | null;
  borrowerId?: string | null;
  requestId?: string | null;
  maintenanceId?: string | null;
  assignedTo?: string | null;
  dueAt?: Date | null;
}

/**
 * Abre una incidencia dentro de la transacción de quien la origina (devolución dañada, reporte del portal o a mano).
 * Deja el evento en el historial del activo, que también sale por webhook.
 */
export async function createIncident(c: Queryable, ctx: Ctx, at: Date, n: NewIncident): Promise<string> {
  if (n.assignedTo) await checkAssignee(c, ctx.orgId, n.assignedTo);
  const severity = n.severity ?? defaultIncidentSeverity(n.kind);
  // El consecutivo es por organización; bloquear la organización evita que dos aperturas tomen el mismo número
  await c.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  const number = Number((await c.query('SELECT coalesce(max(number), 0) + 1 AS n FROM incidents WHERE org_id = $1', [ctx.orgId])).rows[0].n);
  const row = (
    await c.query(
      `INSERT INTO incidents (org_id, number, asset_id, loan_id, borrower_id, request_id, maintenance_id, kind, severity, title, description, photos, assigned_to, due_at, opened_by, opened_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [
        ctx.orgId, number, n.assetId, n.loanId ?? null, n.borrowerId ?? null, n.requestId ?? null, n.maintenanceId ?? null, n.kind, severity,
        n.title, n.description ?? null, n.photos ?? [], n.assignedTo ?? null, n.dueAt ?? incidentDueAt(severity, at), ctx.userId, at,
      ]
    )
  ).rows[0];
  await addEvent(c, {
    orgId: ctx.orgId,
    assetId: n.assetId,
    type: 'INCIDENCIA_ABIERTA',
    actorId: ctx.userId,
    borrowerId: n.borrowerId ?? null,
    loanId: n.loanId ?? null,
    at,
    data: { incidencia: incidentCode(number), tipo: INCIDENT_KIND_LABEL[n.kind], gravedad: INCIDENT_SEVERITY_LABEL[severity] },
    entityId: row.id,
  });
  if (n.assignedTo) {
    await emitEvent(c, {
      orgId: ctx.orgId, type: 'incidencia.asignada', entityId: row.id, assetId: n.assetId, borrowerId: n.borrowerId ?? null, loanId: n.loanId ?? null, actorId: ctx.userId, at,
      data: { incidencia: incidentCode(number) },
    });
  }
  return row.id as string;
}

async function load(c: Queryable, orgId: string, id: string, lock = false) {
  const r = (await c.query(`SELECT * FROM incidents WHERE id = $1 AND org_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, orgId])).rows[0];
  if (!r) throw new AppError('NOT_FOUND', 'Incidencia no encontrada.');
  return r;
}
const assertOpen = (r: any) => {
  if (isIncidentClosed(r.status)) throw new AppError('CONFLICT', 'La incidencia está cerrada.');
};

export async function incidentRoutes(app: FastifyInstance, { db, clock, notifier }: { db: Db; clock: Clock; notifier: Notifier }) {
  const byId = async (orgId: string, id: string) => {
    const r = (await db.pool.query(`${SELECT} WHERE i.id = $1 AND i.org_id = $2`, [id, orgId])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Incidencia no encontrada.');
    return toIncident(r, clock.now());
  };

  app.get('/incidents', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const f = z
      .object({
        status: z.enum(['abiertas', 'cerradas', 'todas']).default('abiertas'),
        severity: SEVERITY.optional(),
        kind: KIND.optional(),
        assetId: z.string().uuid().optional(),
        mine: z.enum(['true', 'false']).optional(),
        siteId: z.string().uuid().optional(),
        q: z.string().trim().max(100).optional(),
      })
      .merge(paging)
      .parse(req.query);
    const where = ['i.org_id = $1'];
    const params: unknown[] = [req.user.orgId];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (f.status === 'abiertas') where.push(`i.status IN ('abierta','en_curso')`);
    if (f.status === 'cerradas') where.push(`i.status IN ('resuelta','descartada')`);
    if (f.severity) add('i.severity = ?', f.severity);
    if (f.kind) add('i.kind = ?', f.kind);
    if (f.assetId) add('i.asset_id = ?', f.assetId);
    if (f.mine === 'true') add('i.assigned_to = ?', req.user.sub);
    if (f.siteId) add('a.site_id = ?', f.siteId);
    if (f.q) {
      const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const num = /^(inc-?)?(\d+)$/i.exec(f.q)?.[2];
      params.push(like);
      const p = `$${params.length}`;
      where.push(`(i.title LIKE ${p} OR a.code LIKE ${p} OR a.name LIKE ${p} OR b.full_name LIKE ${p}${num ? ` OR i.number = ${Number(num)}` : ''})`);
    }
    const offset = (f.page - 1) * f.pageSize;
    // Abiertas: lo más urgente primero (vencidas y de gravedad alta); cerradas: lo más reciente
    const order =
      f.status === 'abiertas'
        ? `FIELD(i.severity, 'alta', 'media', 'baja'), i.due_at`
        : 'i.opened_at DESC';
    const { rows } = await db.pool.query(
      `${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${f.pageSize} OFFSET ${offset}`,
      params
    );
    const total = (await db.pool.query(`SELECT count(*) AS n FROM incidents i JOIN assets a ON a.id = i.asset_id LEFT JOIN borrowers b ON b.id = i.borrower_id WHERE ${where.join(' AND ')}`, params)).rows[0].n;
    const now = clock.now();
    const items = rows.map((r) => toIncident(r, now));
    // Dentro de cada gravedad las vencidas ya quedan primero por la fecha límite
    return { items, total: Number(total) };
  });

  /** Quiénes pueden quedar a cargo: el equipo activo que opera. */
  app.get('/incidents/assignees', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { rows } = await db.pool.query(`SELECT id, name, role FROM users WHERE org_id = $1 AND is_active AND role <> 'consulta' ORDER BY name`, [req.user.orgId]);
    return { items: rows.map((r) => ({ id: r.id, name: r.name, role: r.role })) };
  });

  app.get('/incidents/:id', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const incident = await byId(req.user.orgId, id);
    const { rows } = await db.pool.query(
      'SELECT n.id, n.kind, n.body, n.at, u.name AS author_name FROM incident_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.incident_id = $1 ORDER BY n.at, n.id',
      [id]
    );
    const notes: IncidentNote[] = rows.map((r) => ({ id: String(r.id), kind: r.kind, body: r.body, authorName: r.author_name ?? null, at: iso(r.at)! }));
    return { incident, notes };
  });

  app.post('/incidents', { preHandler: app.requireAuth(ROLES.operate), bodyLimit: 3 * 1024 * 1024 }, async (req, reply) => {
    const body = z
      .object({
        assetId: z.string().uuid().optional(),
        assetCode: z.string().trim().min(1).max(64).optional(),
        kind: KIND,
        severity: SEVERITY.optional(),
        title: optText(200),
        description: optText(4000),
        photos: z.array(PHOTO).max(4).default([]),
        assignedTo: z.string().uuid().nullish(),
        dueAt: z.coerce.date().nullish(),
      })
      .refine((b) => b.assetId || b.assetCode, 'Indica el activo.')
      .parse(req.body);
    const ctx = ctxOf(req);
    const now = clock.now();
    if (body.dueAt && body.dueAt <= now) throw new AppError('BAD_REQUEST', 'La fecha límite debe ser futura.');
    const id = await db.tx(async (c) => {
      const a = (
        body.assetId
          ? await c.query('SELECT id, name FROM assets WHERE id = $1 AND org_id = $2', [body.assetId, ctx.orgId])
          : await c.query('SELECT id, name FROM assets WHERE code = $1 AND org_id = $2', [normalizeCode(body.assetCode!), ctx.orgId])
      ).rows[0];
      if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
      // Si está prestado, la incidencia queda ligada al préstamo y a quien lo tiene
      const loan = (await c.query('SELECT id, borrower_id FROM loans WHERE asset_id = $1 AND returned_at IS NULL', [a.id])).rows[0];
      return createIncident(c, ctx, now, {
        assetId: a.id,
        kind: body.kind,
        severity: body.severity,
        title: body.title ?? `${INCIDENT_KIND_LABEL[body.kind]}: ${a.name}`,
        description: body.description,
        photos: body.photos,
        loanId: loan?.id ?? null,
        borrowerId: loan?.borrower_id ?? null,
        assignedTo: body.assignedTo ?? null,
        dueAt: body.dueAt ?? null,
      });
    });
    if (body.assignedTo && body.assignedTo !== ctx.userId) await notifier.incidentAssigned(id);
    reply.code(201);
    return byId(ctx.orgId, id);
  });

  app.patch('/incidents/:id', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        severity: SEVERITY.optional(),
        status: z.enum(['abierta', 'en_curso']).optional(),
        assignedTo: z.string().uuid().nullable().optional(),
        dueAt: z.coerce.date().optional(),
      })
      .parse(req.body);
    const ctx = ctxOf(req);
    const now = clock.now();
    const assignedChanged = await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id, true);
      assertOpen(r);
      const changes: string[] = [];
      const sets: string[] = [];
      const params: unknown[] = [id];
      const set = (col: string, v: unknown) => {
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      };
      if (body.severity && body.severity !== r.severity) {
        set('severity', body.severity);
        changes.push(`Gravedad: ${INCIDENT_SEVERITY_LABEL[r.severity as IncidentSeverity]} → ${INCIDENT_SEVERITY_LABEL[body.severity]}`);
      }
      if (body.status && body.status !== r.status) {
        set('status', body.status);
        changes.push(`Estado: ${INCIDENT_STATUS_LABEL[r.status as IncidentStatus]} → ${INCIDENT_STATUS_LABEL[body.status]}`);
      }
      let assigned = false;
      if (body.assignedTo !== undefined && body.assignedTo !== r.assigned_to) {
        let name = 'nadie';
        if (body.assignedTo) {
          await checkAssignee(c, ctx.orgId, body.assignedTo);
          name = (await c.query('SELECT name FROM users WHERE id = $1', [body.assignedTo])).rows[0].name;
          assigned = body.assignedTo !== ctx.userId;
        }
        set('assigned_to', body.assignedTo);
        changes.push(`A cargo de ${name}`);
        await emitEvent(c, {
          orgId: ctx.orgId, type: 'incidencia.asignada', entityId: id, assetId: r.asset_id, borrowerId: r.borrower_id, loanId: r.loan_id, actorId: ctx.userId, at: now,
          data: { incidencia: incidentCode(Number(r.number)), aCargo: body.assignedTo ? name : null },
        });
      }
      if (body.dueAt && body.dueAt.getTime() !== new Date(r.due_at).getTime()) {
        if (body.dueAt <= now) throw new AppError('BAD_REQUEST', 'La fecha límite debe ser futura.');
        set('due_at', body.dueAt);
        changes.push('Cambió la fecha límite');
      }
      if (!sets.length) throw new AppError('BAD_REQUEST', 'No hay cambios.');
      await c.query(`UPDATE incidents SET ${sets.join(', ')} WHERE id = $1`, params);
      await addNote(c, ctx.orgId, id, ctx.userId, 'cambio', changes.join('. '), now);
      return assigned;
    });
    if (assignedChanged) await notifier.incidentAssigned(id);
    return byId(ctx.orgId, id);
  });

  app.post('/incidents/:id/notes', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    const ctx = ctxOf(req);
    await db.tx(async (c) => {
      assertOpen(await load(c, ctx.orgId, id, true));
      await addNote(c, ctx.orgId, id, ctx.userId, 'nota', body, clock.now());
    });
    reply.code(201);
    return { ok: true };
  });

  /** Manda el activo a reparar desde la incidencia; la reparación queda ligada a ella. */
  app.post('/incidents/:id/maintenance', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ provider: optText(150) }).parse(req.body ?? {});
    const ctx = ctxOf(req);
    const now = clock.now();
    await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id, true);
      assertOpen(r);
      if (r.maintenance_id) {
        const open = (await c.query('SELECT closed_at FROM maintenance WHERE id = $1', [r.maintenance_id])).rows[0];
        if (open && !open.closed_at) throw new AppError('CONFLICT', 'Esta incidencia ya tiene una reparación abierta.');
      }
      const m = await openMaintenance(c, ctx, now, {
        assetId: r.asset_id,
        reason: `${incidentCode(Number(r.number))}: ${r.title}`,
        provider: body.provider,
        photos: r.photos ?? [],
        loanId: r.loan_id,
      });
      await c.query(`UPDATE incidents SET maintenance_id = $2, status = 'en_curso' WHERE id = $1`, [id, m.id]);
      await addNote(c, ctx.orgId, id, ctx.userId, 'cambio', `Enviado a mantenimiento${body.provider ? ` con ${body.provider}` : ''}`, now);
    });
    reply.code(201);
    return byId(ctx.orgId, id);
  });

  app.post('/incidents/:id/close', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        outcome: z.enum(['resuelta', 'descartada']),
        resolution: z.string().trim().min(3).max(2000),
        borrowerCharge: z.number().nonnegative().max(1e12).nullish(),
      })
      .parse(req.body);
    const ctx = ctxOf(req);
    const now = clock.now();
    await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id, true);
      assertOpen(r);
      if (body.borrowerCharge && !r.borrower_id) throw new AppError('BAD_REQUEST', 'Esta incidencia no tiene a nadie a quien cobrarle.');
      await c.query('UPDATE incidents SET status = $2, resolution = $3, borrower_charge = $4, closed_at = $5, closed_by = $6 WHERE id = $1', [
        id, body.outcome, body.resolution, body.borrowerCharge ?? null, now, ctx.userId,
      ]);
      await addNote(c, ctx.orgId, id, ctx.userId, 'cambio', `${INCIDENT_STATUS_LABEL[body.outcome]}: ${body.resolution}`, now);
      await addEvent(c, {
        orgId: ctx.orgId,
        assetId: r.asset_id,
        type: 'INCIDENCIA_CERRADA',
        actorId: ctx.userId,
        borrowerId: r.borrower_id,
        loanId: r.loan_id,
        at: now,
        data: { incidencia: incidentCode(Number(r.number)), resultado: INCIDENT_STATUS_LABEL[body.outcome], ...(body.borrowerCharge ? { cobro: body.borrowerCharge } : {}) },
        entityId: id,
      });
    });
    return byId(ctx.orgId, id);
  });

  /** Reabrir corrige un cierre por error. Solo quien administra. */
  app.post('/incidents/:id/reopen', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const ctx = ctxOf(req);
    const now = clock.now();
    await db.tx(async (c) => {
      const r = await load(c, ctx.orgId, id, true);
      if (!isIncidentClosed(r.status)) throw new AppError('CONFLICT', 'La incidencia ya está abierta.');
      await c.query(`UPDATE incidents SET status = 'abierta', closed_at = NULL, closed_by = NULL, due_at = GREATEST(due_at, $2) WHERE id = $1`, [
        id, incidentDueAt(r.severity, now),
      ]);
      await addNote(c, ctx.orgId, id, ctx.userId, 'cambio', `Reabierta: ${reason}`, now);
    });
    return byId(ctx.orgId, id);
  });
}
