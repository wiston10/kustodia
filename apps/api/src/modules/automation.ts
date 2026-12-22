import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  allowedActions,
  AUTOMATION_ACTIONS,
  conditionsMatch,
  INCIDENT_KINDS,
  INCIDENT_SEVERITIES,
  MAX_AUTOMATION_RULES,
  WEBHOOK_EVENTS,
  type AutomationRule,
  type AutomationRun,
  type WebhookEvent,
} from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf } from './context';
import { emitEvent } from './domainEvents';
import { hasFeature } from './entitlements';
import { createIncident } from './incidents';
import type { Notifier } from './notifications';

/**
 * Motor de reglas: «cuando pase X (y el activo cumpla Y), hacer Z». Lee los eventos de dominio en orden, con un cursor
 * por regla, así que cada evento se procesa una sola vez aunque el trabajo corra en varios procesos (uq_automation_runs).
 * Las acciones avisan o crean algo nuevo; ninguna borra ni cambia lo que ya existe.
 */

const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : (v ?? {}));
const toRule = (r: any): AutomationRule => ({
  id: r.id,
  name: r.name,
  event: r.event,
  conditions: json(r.conditions),
  action: r.action,
  params: json(r.params),
  isActive: Boolean(r.is_active),
  runs: Number(r.runs),
  lastRunAt: r.last_run_at ? new Date(r.last_run_at).toISOString() : null,
  createdAt: new Date(r.created_at).toISOString(),
});

const events = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];
const conditions = z
  .object({
    categoryId: z.string().uuid().nullish(),
    siteId: z.string().uuid().nullish(),
    minValue: z.number().nonnegative().max(1e12).nullish(),
  })
  .strict();
const params = z.union([
  z.object({ to: z.enum(['admins', 'owner']) }).strict(),
  z.object({ to: z.literal('user'), userId: z.string().uuid() }).strict(),
  z.object({ kind: z.enum(INCIDENT_KINDS), severity: z.enum(INCIDENT_SEVERITIES) }).strict(),
  z.object({ reason: z.string().trim().min(3).max(300) }).strict(),
]);
const ruleBody = z.object({
  name: z.string().trim().min(2).max(120),
  event: z.enum(events),
  conditions: conditions.default({}),
  action: z.enum(AUTOMATION_ACTIONS),
  params,
  isActive: z.boolean().default(true),
});
const patchBody = ruleBody.partial().omit({ event: true, action: true });

/** Que la acción tenga sentido para el evento y sus datos sean los de esa acción. Las referencias son de la organización. */
async function checkRule(q: Queryable, orgId: string, r: z.infer<typeof ruleBody>) {
  if (!allowedActions(r.event).includes(r.action)) throw new AppError('BAD_REQUEST', 'Esa acción no aplica a ese evento.');
  const p = r.params as Record<string, unknown>;
  const fits = r.action === 'avisar' ? 'to' in p : r.action === 'abrir_incidencia' ? 'kind' in p : 'reason' in p;
  if (!fits) throw new AppError('BAD_REQUEST', 'Faltan los datos de la acción.');
  const refs: Array<[string, unknown, string]> = [
    ['asset_categories', r.conditions.categoryId, 'La categoría no existe.'],
    ['sites', r.conditions.siteId, 'La sede no existe.'],
    ['users', p.to === 'user' ? p.userId : null, 'La persona del equipo no existe.'],
  ];
  for (const [table, id, msg] of refs) {
    if (id && !(await q.query(`SELECT 1 FROM ${table} WHERE id = $1 AND org_id = $2`, [id, orgId])).rowCount) throw new AppError('BAD_REQUEST', msg);
  }
}

export async function automationRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const idParam = z.object({ id: z.string().uuid() });

  app.get('/automations', manage, async (req) => {
    const { rows } = await db.pool.query('SELECT * FROM automation_rules WHERE org_id = $1 ORDER BY created_at', [req.user.orgId]);
    return rows.map(toRule);
  });

  app.post('/automations', manage, async (req, reply) => {
    const ctx = ctxOf(req);
    const body = ruleBody.parse(req.body);
    await checkRule(db.pool, ctx.orgId, body);
    const count = Number((await db.pool.query('SELECT count(*) AS n FROM automation_rules WHERE org_id = $1', [ctx.orgId])).rows[0].n);
    if (count >= MAX_AUTOMATION_RULES) throw new AppError('CONFLICT', `Puedes tener hasta ${MAX_AUTOMATION_RULES} reglas.`);
    // Empieza a mirar desde ahora: una regla nueva no actúa sobre lo que ya pasó
    const last = (await db.pool.query('SELECT coalesce(max(id), 0) AS id FROM domain_events WHERE org_id = $1', [ctx.orgId])).rows[0].id;
    const { rows } = await db.pool.query(
      `INSERT INTO automation_rules (org_id, name, event, conditions, action, params, is_active, last_event_id, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [ctx.orgId, body.name, body.event, body.conditions, body.action, body.params, body.isActive, last, ctx.userId, clock.now()]
    );
    reply.code(201);
    return toRule(rows[0]);
  });

  app.patch('/automations/:id', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const orgId = req.user.orgId;
    const cur = (await db.pool.query('SELECT * FROM automation_rules WHERE id = $1 AND org_id = $2', [id, orgId])).rows[0];
    if (!cur) throw new AppError('NOT_FOUND', 'Regla no encontrada.');
    const patch = patchBody.parse(req.body);
    const next = { ...toRule(cur), ...patch, conditions: patch.conditions ?? json(cur.conditions), params: patch.params ?? json(cur.params) };
    await checkRule(db.pool, orgId, next as z.infer<typeof ruleBody>);
    // Al reactivarla sigue desde ahora, no desde donde quedó: no se dispara por lo que pasó mientras estaba apagada
    const resume = patch.isActive === true && !cur.is_active;
    const last = resume ? (await db.pool.query('SELECT coalesce(max(id), 0) AS id FROM domain_events WHERE org_id = $1', [orgId])).rows[0].id : cur.last_event_id;
    const { rows } = await db.pool.query(
      'UPDATE automation_rules SET name = $3, conditions = $4, params = $5, is_active = $6, last_event_id = $7 WHERE id = $1 AND org_id = $2 RETURNING *',
      [id, orgId, next.name, next.conditions, next.params, next.isActive, last]
    );
    return toRule(rows[0]);
  });

  app.delete('/automations/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('DELETE FROM automation_rules WHERE id = $1 AND org_id = $2', [id, req.user.orgId]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Regla no encontrada.');
    reply.code(204);
  });

  app.get('/automations/:id/runs', manage, async (req): Promise<AutomationRun[]> => {
    const { id } = idParam.parse(req.params);
    const { rows } = await db.pool.query(
      `SELECT r.*, e.type AS event_type FROM automation_runs r JOIN domain_events e ON e.id = r.event_id
        WHERE r.rule_id = $1 AND r.org_id = $2 ORDER BY r.id DESC LIMIT 50`,
      [id, req.user.orgId]
    );
    return rows.map((r) => ({ id: String(r.id), eventId: `evt_${r.event_id}`, eventType: r.event_type, status: r.status, detail: r.detail, at: new Date(r.at).toISOString() }));
  });
}

const BATCH = 200;

/** Trabajo periódico: aplica las reglas activas a los eventos nuevos de su tipo. */
export async function runAutomations(db: Db, clock: Clock, notifier: Notifier) {
  const now = clock.now();
  const { rows: rules } = await db.pool.query(
    `SELECT r.*, o.name AS org_name FROM automation_rules r JOIN organizations o ON o.id = r.org_id WHERE r.is_active AND o.is_active ORDER BY r.org_id`
  );
  const allowed = new Map<string, boolean>();
  for (const rule of rules) {
    if (!allowed.has(rule.org_id)) allowed.set(rule.org_id, await hasFeature(db.pool, rule.org_id, 'api_webhooks', now));
    if (!allowed.get(rule.org_id)) continue;
    const { rows: evs } = await db.pool.query(
      `SELECT e.*, a.name AS asset_name, a.code AS asset_code, a.category_id, a.site_id, a.value, b.full_name AS borrower_name
         FROM domain_events e LEFT JOIN assets a ON a.id = e.asset_id LEFT JOIN borrowers b ON b.id = e.borrower_id
        WHERE e.org_id = $1 AND e.type = $2 AND e.id > $3 ORDER BY e.id LIMIT ${BATCH}`,
      [rule.org_id, rule.event, rule.last_event_id]
    );
    for (const ev of evs) await apply(db, now, notifier, rule, ev);
    // Avanza el cursor aunque no hubiera eventos del tipo: la próxima vez no vuelve a leer los mismos
    const top = evs.length === BATCH ? evs[evs.length - 1].id : (await db.pool.query('SELECT coalesce(max(id), 0) AS id FROM domain_events WHERE org_id = $1', [rule.org_id])).rows[0].id;
    await db.pool.query('UPDATE automation_rules SET last_event_id = GREATEST(last_event_id, $2) WHERE id = $1', [rule.id, top]);
  }
}

async function apply(db: Db, now: Date, notifier: Notifier, rule: any, ev: any) {
  const cond = json(rule.conditions);
  const asset = ev.asset_id ? { categoryId: ev.category_id, siteId: ev.site_id, value: ev.value == null ? null : Number(ev.value) } : null;
  if (!conditionsMatch(cond, asset)) return;
  const p = json(rule.params);
  const what = ev.asset_name ? `${ev.asset_name} (${ev.asset_code})` : ev.borrower_name ?? WEBHOOK_EVENTS[ev.type as WebhookEvent];
  let status: 'hecha' | 'omitida' | 'fallida' = 'hecha';
  let detail = '';
  try {
    await db.tx(async (c) => {
      // Se reserva el par regla-evento primero: si otro proceso ya lo tomó, no se repite la acción
      const claim = await c.query('INSERT IGNORE INTO automation_runs (rule_id, org_id, event_id, status, at) VALUES ($1,$2,$3,$4,$5)', [rule.id, rule.org_id, ev.id, 'hecha', now]);
      if (!claim.rowCount) {
        status = 'omitida';
        detail = 'ya procesada';
        return;
      }
      if (rule.action === 'avisar') {
        const who =
          p.to === 'user'
            ? await c.query('SELECT id, name, email FROM users WHERE id = $1 AND org_id = $2 AND is_active', [p.userId, rule.org_id])
            : await c.query(`SELECT id, name, email FROM users WHERE org_id = $1 AND is_active AND role IN (${p.to === 'owner' ? "'owner'" : "'owner','admin'"})`, [rule.org_id]);
        if (!who.rowCount) {
          status = 'omitida';
          detail = 'Nadie a quien avisar';
        }
        for (const u of who.rows) {
          await notifier.ruleEmail({
            orgId: rule.org_id,
            recipient: u.email,
            subject: `${rule.name}: ${what}`,
            body: `Hola, ${u.name}.\n${WEBHOOK_EVENTS[ev.type as WebhookEvent]}: ${what}.\n\nEste aviso lo manda la regla «${rule.name}» de ${rule.org_name}. Puedes cambiarla en Integraciones › Reglas automáticas.\n${notifier.appUrl}`,
            key: `regla:${rule.id}:${ev.id}:${u.id}`,
          });
        }
        if (who.rowCount) detail = `Aviso a ${who.rowCount} ${who.rowCount === 1 ? 'persona' : 'personas'} del equipo`;
      } else if (rule.action === 'abrir_incidencia') {
        if (!ev.asset_id) {
          status = 'omitida';
          detail = 'El evento no tiene activo';
          return void (await mark(c, rule.id, ev.id, status, detail));
        }
        const open = await c.query(`SELECT number FROM incidents WHERE org_id = $1 AND asset_id = $2 AND kind = $3 AND status IN ('abierta','en_curso') LIMIT 1`, [rule.org_id, ev.asset_id, p.kind]);
        if (open.rowCount) {
          status = 'omitida';
          detail = `Ya hay una incidencia abierta de ese tipo (INC-${open.rows[0].number})`;
          return void (await mark(c, rule.id, ev.id, status, detail));
        }
        await createIncident(c, { orgId: rule.org_id, userId: rule.created_by ?? null, canApprove: true }, now, {
          assetId: ev.asset_id, loanId: ev.loan_id, borrowerId: ev.borrower_id, kind: p.kind, severity: p.severity,
          title: `${rule.name}: ${what}`.slice(0, 200), description: `Abierta por la regla «${rule.name}» al ocurrir: ${WEBHOOK_EVENTS[ev.type as WebhookEvent]}.`,
        });
        detail = 'Incidencia abierta';
      } else {
        if (!ev.borrower_id) {
          status = 'omitida';
          detail = 'El evento no tiene persona';
          return void (await mark(c, rule.id, ev.id, status, detail));
        }
        const reason = `${p.reason} (regla «${rule.name}»)`.slice(0, 500);
        await c.query(`INSERT INTO sanctions (org_id, borrower_id, loan_id, kind, reason, starts_at, created_by) VALUES ($1,$2,$3,'advertencia',$4,$5,$6)`, [rule.org_id, ev.borrower_id, ev.loan_id, reason, now, rule.created_by]);
        await emitEvent(c, { orgId: rule.org_id, type: 'persona.sancionada', entityId: ev.borrower_id, borrowerId: ev.borrower_id, at: now, data: { tipo: 'advertencia', motivo: reason, hasta: null, regla: rule.name } });
        detail = 'Advertencia registrada';
      }
      await mark(c, rule.id, ev.id, status, detail);
    });
  } catch (err) {
    // Se registra la falla sin detener las demás reglas; el evento no se reintenta para no repetir acciones a medias
    status = 'fallida';
    detail = (err as Error).message.slice(0, 500);
    await db.pool.query('INSERT IGNORE INTO automation_runs (rule_id, org_id, event_id, status, detail, at) VALUES ($1,$2,$3,$4,$5,$6)', [rule.id, rule.org_id, ev.id, status, detail, now]);
  }
  if (status === 'hecha') await db.pool.query('UPDATE automation_rules SET runs = runs + 1, last_run_at = $2 WHERE id = $1', [rule.id, now]);
}

const mark = (c: Queryable, ruleId: string, eventId: unknown, status: string, detail: string) =>
  c.query('UPDATE automation_runs SET status = $3, detail = $4 WHERE rule_id = $1 AND event_id = $2', [ruleId, eventId, status, detail.slice(0, 500)]);

