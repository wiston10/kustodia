import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  APPROVAL_KINDS,
  canDecideStep,
  matchApprovalRule,
  MAX_APPROVAL_STEPS,
  shouldEscalate,
  stepLabel,
  type ApprovalRule,
  type ApprovalStep,
  type RequestApproval,
  type RequestKind,
  type UserRole,
} from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { idParam } from './context';
import type { Notifier } from './notifications';

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : (v as T));

const toRule = (r: any): ApprovalRule => ({
  id: r.id,
  name: r.name,
  position: Number(r.position),
  categoryId: r.category_id,
  categoryName: r.category_name ?? null,
  minValue: num(r.min_value),
  appliesTo: json<RequestKind[]>(r.applies_to),
  steps: json<ApprovalStep[]>(r.steps),
  escalateAfterHours: num(r.escalate_after_hours),
  isActive: Boolean(r.is_active),
});

const RULES_SQL = `SELECT r.*, c.name AS category_name FROM approval_rules r LEFT JOIN asset_categories c ON c.id = r.category_id WHERE r.org_id = $1 ORDER BY r.position, r.created_at`;

/**
 * Al crear una solicitud, busca la primera regla que aplica y le copia sus niveles. Sin regla, la solicitud queda como
 * siempre: un visto bueno de quien administra.
 */
/** Regla que aplicaría a un pedido de este activo, si hay alguna. */
export async function ruleForAsset(q: Queryable, orgId: string, kind: RequestKind, asset: { category_id?: string | null; value?: unknown }) {
  const rules = (await q.query(RULES_SQL, [orgId])).rows.map(toRule);
  return matchApprovalRule(rules, { kind, categoryId: asset.category_id ?? null, value: num(asset.value) });
}

export async function applyApprovalRule(q: Queryable, requestId: string, now: Date) {
  const r = (
    await q.query(
      `SELECT q.org_id, q.kind, a.category_id, a.value FROM requests q JOIN assets a ON a.id = q.asset_id WHERE q.id = $1`,
      [requestId]
    )
  ).rows[0];
  if (!r || !APPROVAL_KINDS.includes(r.kind)) return;
  const rules = (await q.query(RULES_SQL, [r.org_id])).rows.map(toRule);
  const rule = matchApprovalRule(rules, { kind: r.kind, categoryId: r.category_id, value: num(r.value) });
  if (!rule) return;
  // Guarda el nombre de cada persona para mostrarlo aunque luego cambie
  const steps: ApprovalStep[] = [];
  for (const s of rule.steps) {
    if ('userId' in s) {
      const u = (await q.query('SELECT name FROM users WHERE id = $1', [s.userId])).rows[0];
      steps.push({ userId: s.userId, name: u?.name ?? 'Persona del equipo' });
    } else steps.push(s);
  }
  await q.query(
    'UPDATE requests SET approval_rule_id = $2, approval_steps = $3, approval_level = 1, level_since = $4, escalate_after_hours = $5 WHERE id = $1',
    [requestId, rule.id, JSON.stringify(steps), now, rule.escalateAfterHours]
  );
}

export const requestSteps = (row: any): ApprovalStep[] | null => (row.approval_steps ? json<ApprovalStep[]>(row.approval_steps) : null);

/** Qué ve cada quien de los niveles de una solicitud. `decided` son sus filas de request_approvals. */
export function buildApproval(row: any, decided: any[], user: { id: string; role: UserRole }, now: Date): RequestApproval | null {
  const steps = requestSteps(row);
  if (!steps) return null;
  const level = Number(row.approval_level);
  const pending = row.status === 'pendiente';
  return {
    level,
    levels: steps.length,
    steps: steps.map((s, i) => {
      const d = decided.find((x) => Number(x.level) === i + 1);
      return { label: stepLabel(s), decision: d?.decision ?? null, decidedByName: d?.decided_by_name ?? null, at: d ? new Date(d.at).toISOString() : null };
    }),
    escalated: pending && (Boolean(row.escalated_at) || shouldEscalate(row.level_since, num(row.escalate_after_hours), now)),
    canDecide: pending && canDecideStep(steps[level - 1], user),
  };
}

export async function approvalsFor(q: Queryable, requestIds: string[]) {
  if (!requestIds.length) return new Map<string, any[]>();
  const { rows } = await q.query(
    `SELECT a.request_id, a.level, a.decision, a.at, u.name AS decided_by_name FROM request_approvals a LEFT JOIN users u ON u.id = a.decided_by
      WHERE a.request_id IN (${requestIds.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY a.level`,
    requestIds
  );
  const by = new Map<string, any[]>();
  for (const r of rows) by.set(r.request_id, [...(by.get(r.request_id) ?? []), r]);
  return by;
}

/** Quién del equipo responde un nivel, para avisarle. */
async function approversOf(q: Queryable, orgId: string, step: ApprovalStep | undefined) {
  if (step && 'userId' in step) return (await q.query(`SELECT id, name, email FROM users WHERE id = $1 AND org_id = $2 AND is_active`, [step.userId, orgId])).rows;
  const roles = step && 'role' in step && step.role === 'owner' ? ['owner'] : ['owner', 'admin'];
  return (await q.query(`SELECT id, name, email FROM users WHERE org_id = $1 AND is_active AND role IN (${roles.map((r) => `'${r}'`).join(',')})`, [orgId])).rows;
}

/**
 * Tarea periódica: avisa por correo a quien le toca responder un nivel y escala lo que lleva demasiado esperando
 * (avisa al dueño y lo marca). Cada aviso sale una sola vez.
 */
export async function runApprovalNotices(db: Db, clock: Clock, notifier: Notifier) {
  const now = clock.now();
  const { rows } = await db.pool.query(
    `SELECT q.id, q.org_id, q.kind, q.approval_steps, q.approval_level, q.notified_level, q.level_since, q.escalate_after_hours, q.escalated_at,
            a.name AS asset_name, a.code AS asset_code, b.full_name
       FROM requests q JOIN assets a ON a.id = q.asset_id JOIN borrowers b ON b.id = q.borrower_id
      WHERE q.status = 'pendiente' AND q.approval_level > 0
        AND (q.notified_level < q.approval_level OR (q.escalated_at IS NULL AND q.escalate_after_hours IS NOT NULL))`
  );
  for (const r of rows) {
    const steps = requestSteps(r)!;
    const level = Number(r.approval_level);
    const what = `${r.kind === 'renovacion' ? 'Renovación' : 'Préstamo'} de ${r.asset_name} (${r.asset_code}) para ${r.full_name}`;
    if (Number(r.notified_level) < level) {
      for (const u of await approversOf(db.pool, r.org_id, steps[level - 1])) {
        if (!u.email) continue;
        await notifier.staffEmail({
          orgId: r.org_id, recipient: u.email,
          subject: `Te toca aprobar: ${r.asset_name}`,
          body: `Hola, ${u.name}.\n${what} espera tu visto bueno (nivel ${level} de ${steps.length}).\nRespóndela en ${notifier.appUrl}/solicitudes`,
          key: `aprobacion:${r.id}:${level}:${u.id}`,
        });
      }
      await db.pool.query('UPDATE requests SET notified_level = $2 WHERE id = $1', [r.id, level]);
    }
    if (!r.escalated_at && shouldEscalate(r.level_since, num(r.escalate_after_hours), now)) {
      for (const u of await approversOf(db.pool, r.org_id, { role: 'owner' })) {
        if (!u.email) continue;
        await notifier.staffEmail({
          orgId: r.org_id, recipient: u.email,
          subject: `Solicitud escalada: ${r.asset_name}`,
          body: `Hola, ${u.name}.\n${what} lleva más de ${r.escalate_after_hours} h esperando el nivel ${level} de ${steps.length} (${stepLabel(steps[level - 1])}).\nComo dueño puedes responderla en ${notifier.appUrl}/solicitudes`,
          key: `aprobacion:${r.id}:${level}:escalada:${u.id}`,
        });
      }
      await db.pool.query('UPDATE requests SET escalated_at = $2 WHERE id = $1', [r.id, now]);
    }
  }
}

const stepSchema = z.union([z.object({ role: z.enum(['admin', 'owner']) }), z.object({ userId: z.string().uuid() })]);
const ruleBody = z.object({
  name: z.string().trim().min(2).max(120),
  categoryId: z.string().uuid().nullish(),
  minValue: z.number().nonnegative().max(1e12).nullish(),
  appliesTo: z.array(z.enum(['prestamo', 'renovacion'])).min(1).max(2).default(['prestamo', 'renovacion']),
  steps: z.array(stepSchema).min(1).max(MAX_APPROVAL_STEPS),
  escalateAfterHours: z.number().int().min(1).max(720).nullish(),
  isActive: z.boolean().default(true),
});

async function checkRuleRefs(q: Queryable, orgId: string, b: { categoryId?: string | null; steps?: ApprovalStep[] }) {
  if (b.categoryId && !(await q.query('SELECT 1 FROM asset_categories WHERE id = $1 AND org_id = $2', [b.categoryId, orgId])).rowCount) {
    throw new AppError('BAD_REQUEST', 'Esa categoría no existe.');
  }
  for (const s of b.steps ?? []) {
    if ('userId' in s && !(await q.query(`SELECT 1 FROM users WHERE id = $1 AND org_id = $2 AND is_active AND role <> 'consulta'`, [s.userId, orgId])).rowCount) {
      throw new AppError('BAD_REQUEST', 'Cada nivel debe responderlo alguien activo del equipo que pueda operar.');
    }
  }
}

export async function approvalRuleRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const byId = async (orgId: string, id: string) => {
    const r = (await db.pool.query(`SELECT r.*, c.name AS category_name FROM approval_rules r LEFT JOIN asset_categories c ON c.id = r.category_id WHERE r.id = $1 AND r.org_id = $2`, [id, orgId])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Regla no encontrada.');
    return toRule(r);
  };

  app.get('/approval-rules', manage, async (req) => ({ items: (await db.pool.query(RULES_SQL, [req.user.orgId])).rows.map(toRule) }));

  app.post('/approval-rules', manage, async (req, reply) => {
    const b = ruleBody.parse(req.body);
    await checkRuleRefs(db.pool, req.user.orgId, b);
    const position = Number((await db.pool.query('SELECT coalesce(max(position), 0) + 1 AS p FROM approval_rules WHERE org_id = $1', [req.user.orgId])).rows[0].p);
    const { rows } = await db.pool.query(
      `INSERT INTO approval_rules (org_id, name, position, category_id, min_value, applies_to, steps, escalate_after_hours, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [req.user.orgId, b.name, position, b.categoryId ?? null, b.minValue ?? null, JSON.stringify(b.appliesTo), JSON.stringify(b.steps), b.escalateAfterHours ?? null, b.isActive, req.user.sub]
    );
    reply.code(201);
    return byId(req.user.orgId, rows[0].id);
  });

  app.patch('/approval-rules/:id', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = ruleBody.partial().extend({ position: z.number().int().min(0).max(10_000).optional() }).parse(req.body);
    await byId(req.user.orgId, id);
    await checkRuleRefs(db.pool, req.user.orgId, b);
    const cols: Record<string, unknown> = {
      name: b.name,
      position: b.position,
      category_id: b.categoryId,
      min_value: b.minValue,
      applies_to: b.appliesTo && JSON.stringify(b.appliesTo),
      steps: b.steps && JSON.stringify(b.steps),
      escalate_after_hours: b.escalateAfterHours,
      is_active: b.isActive,
    };
    const params: unknown[] = [id];
    const sets: string[] = [];
    for (const [k, v] of Object.entries(cols)) {
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
    if (!sets.length) throw new AppError('BAD_REQUEST', 'No hay cambios.');
    await db.pool.query(`UPDATE approval_rules SET ${sets.join(', ')} WHERE id = $1`, params);
    return byId(req.user.orgId, id);
  });

  // Borrar una regla no cambia las solicitudes en curso: llevan su copia de los niveles
  app.delete('/approval-rules/:id', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    await byId(req.user.orgId, id);
    await db.pool.query('DELETE FROM approval_rules WHERE id = $1', [id]);
    return { ok: true };
  });
}
