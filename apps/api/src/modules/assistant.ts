import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/db';
import { basicAnswer, type AssistantEngine } from '../lib/assistant';
import { createAssistantData } from '../lib/assistantData';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import type { InsightService } from './insights';
import { getOrganizationEntitlements } from './entitlements';

export interface AssistantConfig {
  engine: AssistantEngine | null;
  dailyLimit: number;
}

export async function assistantRoutes(app: FastifyInstance, { db, clock, insights, assistant }: { db: Db; clock: Clock; insights: InsightService; assistant: AssistantConfig }) {
  const dataFor = createAssistantData(db, clock, insights);
  const orgOf = async (id: string) => (await db.pool.query('SELECT name, timezone, assistant_enabled FROM organizations WHERE id = $1', [id])).rows[0];
  const dayOf = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(clock.now());
  /** Tope diario: el del plan (o su excepción); si el plan no fija uno, el general de la instalación. */
  const limitOf = async (orgId: string) => {
    const { entitlements } = await getOrganizationEntitlements(db.pool, orgId, clock.now());
    return { included: entitlements.enabledFeatures.includes('asistente'), dailyLimit: entitlements.usageLimits.assistantQuestionsPerDay ?? assistant.dailyLimit };
  };

  app.get('/assistant', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const o = await orgOf(req.user.orgId);
    const used = (await db.pool.query('SELECT questions FROM assistant_usage WHERE org_id = $1 AND day = $2', [req.user.orgId, dayOf(o.timezone)])).rows[0]?.questions ?? 0;
    const { included, dailyLimit } = await limitOf(req.user.orgId);
    return { available: Boolean(assistant.engine), enabled: o.assistant_enabled, usedToday: used, dailyLimit, included };
  });

  app.patch('/assistant', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.pool.query('UPDATE organizations SET assistant_enabled = $2 WHERE id = $1', [req.user.orgId, enabled]);
    return { enabled };
  });

  app.post('/assistant/ask', { preHandler: [app.requireAuth(ROLES.operate), app.requireFeature('asistente')], config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req) => {
    const { turns } = z
      .object({ turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(4000) })).min(1).max(12) })
      .parse(req.body);
    if (turns[0].role !== 'user' || turns.at(-1)!.role !== 'user') throw new AppError('BAD_REQUEST', 'Escribe una pregunta.');
    const orgId = req.user.orgId;
    const o = await orgOf(orgId);
    const data = dataFor(orgId, o.timezone);
    if (!assistant.engine || !o.assistant_enabled) return { engine: 'basico', text: await basicAnswer(turns.at(-1)!.text, data) };

    // Se cuenta antes de preguntar: varias a la vez no se saltan el tope
    const day = dayOf(o.timezone);
    const { dailyLimit } = await limitOf(orgId);
    const count = () =>
      db.pool.query('UPDATE assistant_usage SET questions = questions + 1 WHERE org_id = $1 AND day = $2 AND questions < $3', [orgId, day, dailyLimit]);
    // Primero suma; si aún no hay fila del día, la crea; si otra pregunta la creó al mismo tiempo, vuelve a sumar
    let counted = await count();
    if (!counted.rowCount && dailyLimit > 0) {
      counted = await db.pool.query('INSERT IGNORE INTO assistant_usage (org_id, day, questions) VALUES ($1, $2, 1)', [orgId, day]);
      if (!counted.rowCount) counted = await count();
    }
    if (!counted.rowCount) throw new AppError('CONFLICT', 'Llegaron al tope de preguntas de hoy. Mañana se reinicia.');
    const today = new Intl.DateTimeFormat('es-CO', { dateStyle: 'full', timeStyle: 'short', timeZone: o.timezone }).format(clock.now());
    const a = await assistant.engine({ turns, data, orgName: o.name, today });
    await db.pool.query('UPDATE assistant_usage SET input_tokens = input_tokens + $3, output_tokens = output_tokens + $4 WHERE org_id = $1 AND day = $2', [orgId, day, a.inputTokens, a.outputTokens]);
    return { engine: 'ia', text: a.text };
  });
}
