import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dueNotice, normalizePhone, PLAN_LABEL, resolveNotify, resolvePolicy, type NotifyChannel, type Plan } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import type { Messenger, WhatsappTemplate } from '../lib/messenger';
import { ROLES } from '../plugins/auth';
import { paging } from './context';
import { assertFeature, hasFeature } from './entitlements';

const MAX_ATTEMPTS = 3;
const DAY_MS = 86_400_000;

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const localDate = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('es-CO', { dateStyle: 'full', timeStyle: 'short', timeZone }).format(d);
const localHour = (d: Date, timeZone: string) => Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(d));

function emailHtml(body: string, orgName: string) {
  const text = body.split('\n').map((l) => `<p style="margin:0 0 12px">${escapeHtml(l)}</p>`).join('');
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;color:#0f172a">
<h2 style="color:#0f766e">${escapeHtml(orgName)}</h2>${text}
<p style="color:#64748b;font-size:12px">Enviado por Kustodia en nombre de ${escapeHtml(orgName)}.</p></div>`;
}

export function createNotifier(db: Db, clock: Clock, messenger: Messenger, appUrl: string) {
  interface Notice {
    orgId: string;
    loanId?: string;
    borrowerId?: string;
    kind: 'por_vencer' | 'vencido' | 'plan' | 'prueba' | 'solicitud' | 'zona' | 'incidencia' | 'aprobacion' | 'resumen' | 'regla';
    channel: NotifyChannel;
    recipient: string;
    subject: string;
    body: string;
    params?: string[];
    key: string;
  }
  const enqueue = async (n: Notice) =>
    (
      await db.pool.query(
        `INSERT IGNORE INTO notifications (org_id, loan_id, borrower_id, kind, channel, recipient, subject, body, params, next_at, created_at, dedupe_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11) RETURNING id`,
        [n.orgId, n.loanId ?? null, n.borrowerId ?? null, n.kind, n.channel, n.recipient, n.subject, n.body, n.params ?? [], clock.now(), n.key]
      )
    ).rows[0]?.id as string | undefined;

  /** Revisa los préstamos abiertos de las organizaciones con avisos encendidos y encola los que tocan. */
  async function queueLoans() {
    const now = clock.now();
    const { rows } = await db.pool.query(
      `SELECT l.id, l.org_id, l.borrower_id, l.checked_out_at, l.due_at, a.name AS asset_name, a.code AS asset_code,
              b.full_name, b.email, b.phone, o.name AS org_name, o.notify, o.policy, o.timezone
         FROM loans l
         JOIN organizations o ON o.id = l.org_id AND o.is_active
         JOIN assets a ON a.id = l.asset_id
         JOIN borrowers b ON b.id = l.borrower_id
        WHERE l.returned_at IS NULL AND l.due_at < $1
          AND ((JSON_VALUE(o.notify, '$.email') IN ('true', '1')) OR (JSON_VALUE(o.notify, '$.whatsapp') IN ('true', '1')))`,
      [new Date(now.getTime() + 7 * DAY_MS)]
    );
    for (const r of rows) {
      const settings = resolveNotify(r.notify);
      const notice = dueNotice({ checkedOutAt: r.checked_out_at, dueAt: r.due_at }, settings, resolvePolicy(r.policy).graceMinutes, now);
      if (!notice) continue;
      // Insistir de madrugada no ayuda: lo vencido se avisa entre las 7 a. m. y las 8 p. m. de la organización.
      const hour = localHour(now, r.timezone);
      if (notice.kind === 'vencido' && (hour < 7 || hour >= 20)) continue;

      const when = localDate(r.due_at, r.timezone);
      const item = `${r.asset_name} (${r.asset_code})`;
      const late = notice.kind === 'vencido';
      const subject = late ? `Devolución vencida: ${r.asset_name}` : `Recuerda devolver: ${r.asset_name}`;
      const body = late
        ? `Hola, ${r.full_name}.\nLa devolución de ${item} venció el ${when}.\nDevuélvelo cuanto antes a ${r.org_name}. Si ya lo entregaste, ignora este mensaje.`
        : `Hola, ${r.full_name}.\nRecuerda devolver ${item} a más tardar el ${when}.\nGracias, ${r.org_name}.`;
      const base = { orgId: r.org_id, loanId: r.id, borrowerId: r.borrower_id, kind: notice.kind, subject, body };
      const key = `loan:${r.id}:${notice.kind}:${late ? notice.seq : 0}`;
      if (settings.email && r.email) await enqueue({ ...base, channel: 'email', recipient: r.email, key: `${key}:email` });
      // WhatsApp es de planes con «avisos por WhatsApp»; si el plan bajó, se sigue avisando por correo
      const phone = settings.whatsapp && (await hasFeature(db.pool, r.org_id, 'avisos_whatsapp', now)) ? normalizePhone(r.phone, messenger.defaultCountry) : null;
      if (phone) {
        await enqueue({ ...base, channel: 'whatsapp', recipient: phone, params: [r.full_name, item, when, r.org_name], key: `${key}:whatsapp` });
      }
    }
  }

  /** Avisa al dueño tres días antes de que termine la prueba o lo pagado por adelantado. */
  async function queuePlans() {
    const now = clock.now();
    const { rows } = await db.pool.query(
      `SELECT o.*, u.email, u.name AS owner_name FROM organizations o
         JOIN users u ON u.org_id = o.id AND u.role = 'owner' AND u.is_active
        WHERE o.is_active AND o.plan_until > $1 AND o.plan_until <= $2
          AND (o.billing_status = 'prueba' OR (o.billing_status = 'activa' AND o.billing_provider <> 'stripe'))`,
      [now, new Date(now.getTime() + 3 * DAY_MS)]
    );
    for (const o of rows) {
      const plan = PLAN_LABEL[o.plan as Plan];
      const what = o.billing_status === 'prueba' ? `La prueba gratis del plan ${plan}` : `Tu plan ${plan}`;
      await enqueue({
        orgId: o.id, kind: 'plan', channel: 'email', recipient: o.email,
        subject: `${what} termina pronto`,
        body: `Hola, ${o.owner_name}.\n${what} termina el ${localDate(o.plan_until, o.timezone)}.\nPara conservar tu límite de ${o.asset_limit} activos, renueva desde Ajustes en ${appUrl}. Si no renuevas, pasas al plan Gratis y no se borra nada.`,
        key: `plan:${o.id}:${new Date(o.plan_until).toISOString()}`,
      });
    }
  }

  async function deliver(n: any) {
    const send = n.channel === 'email' ? messenger.email : messenger.whatsapp;
    if (messenger.simulated) return 'simulado' as const;
    if (!send) throw new Error(n.channel === 'email' ? 'El correo no está configurado en el servidor.' : 'WhatsApp no está configurado en el servidor.');
    if (n.channel === 'email') {
      await messenger.email!({ to: n.recipient, subject: n.subject, text: n.body, html: emailHtml(n.body, n.org_name) });
    } else {
      const template: WhatsappTemplate = n.kind === 'vencido' ? 'vencido' : 'por_vencer';
      await messenger.whatsapp!({ to: n.recipient, template, params: n.params });
    }
    return 'enviado' as const;
  }

  async function flush(onlyId?: string) {
    // Si ya lo devolvieron antes de salir el aviso, no se envía.
    await db.pool.query(
      `UPDATE notifications n JOIN loans l ON l.id = n.loan_id SET n.status = 'cancelado' WHERE n.status = 'pendiente' AND l.returned_at IS NOT NULL`
    );
    const { rows } = await db.pool.query(
      `SELECT n.*, o.name AS org_name FROM notifications n JOIN organizations o ON o.id = n.org_id
        WHERE n.status = 'pendiente' AND n.next_at <= $1 AND ($2 IS NULL OR n.id = $2) ORDER BY n.id LIMIT 200`,
      [clock.now(), onlyId ?? null]
    );
    for (const n of rows) {
      try {
        const status = await deliver(n);
        await db.pool.query('UPDATE notifications SET status = $2, sent_at = $3, attempts = attempts + 1, error = NULL WHERE id = $1', [n.id, status, clock.now()]);
      } catch (e) {
        const attempts = n.attempts + 1;
        await db.pool.query('UPDATE notifications SET status = $2, attempts = $3, error = $4, next_at = $5 WHERE id = $1', [
          n.id, attempts >= MAX_ATTEMPTS || onlyId ? 'fallido' : 'pendiente', attempts, (e as Error).message.slice(0, 500),
          new Date(clock.now().getTime() + attempts * 10 * 60_000),
        ]);
      }
    }
  }

  return {
    messenger,
    /** Le cuenta por correo a quien pidió desde el portal. Sale con la siguiente tanda de avisos. */
    async requestDecided(id: string) {
      const r = (
        await db.pool.query(
          `SELECT r.*, a.name AS asset_name, b.full_name, b.email, o.name AS org_name, o.notify, o.timezone FROM requests r JOIN assets a ON a.id = r.asset_id
             JOIN borrowers b ON b.id = r.borrower_id JOIN organizations o ON o.id = r.org_id WHERE r.id = $1 AND r.source = 'portal' AND r.kind <> 'dano'`,
          [id]
        )
      ).rows[0];
      if (!r?.email || !resolveNotify(r.notify).email) return;
      const ok = r.status === 'aprobada';
      const what = r.kind === 'renovacion' ? `la renovación de ${r.asset_name}` : r.asset_name;
      const detail = !ok
        ? r.decision_note ? `Motivo: ${r.decision_note}` : ''
        : r.kind === 'renovacion'
          ? `La nueva fecha de devolución es el ${localDate(r.ends_at, r.timezone)}.`
          : `Puedes recogerlo desde el ${localDate(r.starts_at, r.timezone)}. Devuélvelo a más tardar el ${localDate(r.ends_at, r.timezone)}.`;
      await enqueue({
        orgId: r.org_id, borrowerId: r.borrower_id, kind: 'solicitud', channel: 'email', recipient: r.email,
        subject: ok ? `Aprobado: ${r.asset_name}` : `No se aprobó: ${r.asset_name}`,
        body: [`Hola, ${r.full_name}.`, ok ? `Aprobaron tu solicitud: ${what}.` : `No aprobaron tu solicitud: ${what}.`, detail, r.org_name].filter(Boolean).join('\n'),
        key: `solicitud:${id}`,
      });
    },
    /** Avisa por correo a quienes administran que un activo salió de las zonas. */
    async zoneExit(assetId: string, at: Date) {
      const { rows } = await db.pool.query(
        `SELECT a.org_id, a.name, a.code, o.timezone, u.id AS user_id, u.email, u.name AS user_name, b.full_name AS holder FROM assets a
           JOIN organizations o ON o.id = a.org_id AND coalesce((JSON_VALUE(o.location, '$.alertEmail') IN ('true', '1')), true)
           JOIN users u ON u.org_id = o.id AND u.role IN ('owner','admin') AND u.is_active
           LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL LEFT JOIN borrowers b ON b.id = l.borrower_id WHERE a.id = $1`,
        [assetId]
      );
      for (const r of rows) {
        await enqueue({
          orgId: r.org_id, kind: 'zona', channel: 'email', recipient: r.email, subject: `${r.name} salió de la zona permitida`,
          body: `Hola, ${r.user_name}.\n${r.name} (${r.code}) salió de las zonas permitidas el ${localDate(at, r.timezone)}.\n${r.holder ? `Lo tiene ${r.holder}.` : 'No está prestado a nadie.'}\nMira su última ubicación en ${appUrl}.`,
          key: `zona:${assetId}:${r.user_id}:${at.toISOString()}`,
        });
      }
    },
    /** Correo a alguien del equipo (aprobaciones que esperan). Sale con la siguiente tanda; `key` evita repetirlo. */
    async staffEmail(n: { orgId: string; recipient: string; subject: string; body: string; key: string }) {
      await enqueue({ ...n, kind: 'aprobacion', channel: 'email' });
    },
    /** Resumen semanal al dueño o un administrador. `key` evita mandarlo dos veces la misma semana. */
    async digestEmail(n: { orgId: string; recipient: string; subject: string; body: string; key: string }) {
      await enqueue({ ...n, kind: 'resumen', channel: 'email' });
    },
    /** Correo que manda una regla automática. */
    async ruleEmail(n: { orgId: string; recipient: string; subject: string; body: string; key: string }) {
      await enqueue({ ...n, kind: 'regla', channel: 'email' });
    },
    appUrl,
    /** Le avisa por correo a quien le asignan una incidencia. Sale con la siguiente tanda de avisos. */
    async incidentAssigned(id: string) {
      const r = (
        await db.pool.query(
          `SELECT i.org_id, i.number, i.title, i.severity, i.due_at, i.assigned_to, a.code, u.email, u.name AS user_name, o.timezone FROM incidents i
             JOIN assets a ON a.id = i.asset_id JOIN users u ON u.id = i.assigned_to AND u.is_active JOIN organizations o ON o.id = i.org_id
            WHERE i.id = $1`,
          [id]
        )
      ).rows[0];
      if (!r?.email) return;
      const code = `INC-${r.number}`;
      await enqueue({
        orgId: r.org_id, kind: 'incidencia', channel: 'email', recipient: r.email,
        subject: `Te asignaron la incidencia ${code}`,
        body: `Hola, ${r.user_name}.\nQuedaste a cargo de ${code}: ${r.title} (activo ${r.code}, gravedad ${r.severity}).\nHay que resolverla a más tardar el ${localDate(r.due_at, r.timezone)}.\nÁbrela en ${appUrl}/incidencias/${id}`,
        key: `incidencia:${id}:${r.assigned_to}:${clock.now().getTime()}`,
      });
    },
    async run() {
      await queueLoans();
      await queuePlans();
      await flush();
    },
    async sendTest(orgId: string, orgName: string, channel: NotifyChannel, recipient: string) {
      const when = localDate(clock.now(), 'America/Bogota');
      const id = await enqueue({
        orgId, channel, recipient, kind: 'prueba', subject: 'Prueba de avisos de Kustodia',
        body: `Este es un mensaje de prueba de ${orgName}.\nSi lo recibiste, los avisos de vencimiento funcionan.`,
        params: ['Persona de prueba', 'Activo de prueba (TEST-1)', when, orgName],
        key: `test:${orgId}:${channel}:${clock.now().getTime()}:${Math.random()}`,
      });
      await flush(id);
      return (await db.pool.query('SELECT * FROM notifications WHERE id = $1', [id])).rows[0];
    },
  };
}
export type Notifier = ReturnType<typeof createNotifier>;

const toLog = (r: any) => ({
  id: Number(r.id),
  kind: r.kind,
  channel: r.channel,
  recipient: r.recipient,
  subject: r.subject,
  status: r.status,
  error: r.error,
  createdAt: new Date(r.created_at).toISOString(),
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
});

const isTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export async function notificationRoutes(app: FastifyInstance, { db, notifier, clock }: { db: Db; notifier: Notifier; clock: Clock }) {
  const clockNow = () => clock.now();
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const channels = () => {
    const state = (send: unknown) => (notifier.messenger.simulated ? 'simulado' : send ? 'listo' : 'sin_configurar');
    return { email: state(notifier.messenger.email), whatsapp: state(notifier.messenger.whatsapp) };
  };
  const settings = async (orgId: string) => {
    const o = (await db.pool.query('SELECT notify, timezone FROM organizations WHERE id = $1', [orgId])).rows[0];
    return { settings: resolveNotify(o.notify), timezone: o.timezone as string, channels: channels() };
  };

  app.get('/notifications/settings', manage, async (req) => settings(req.user.orgId));

  app.patch('/notifications/settings', manage, async (req) => {
    const { timezone, ...patch } = z
      .object({
        email: z.boolean(),
        whatsapp: z.boolean(),
        hoursBefore: z.number().int().min(1).max(168),
        overdueEveryDays: z.number().int().min(1).max(30),
        maxOverdue: z.number().int().min(0).max(10),
        timezone: z.string().max(60).refine(isTimezone, 'Zona horaria desconocida'),
      })
      .partial()
      .parse(req.body);
    const current = await settings(req.user.orgId);
    // Encender WhatsApp exige el plan; si ya estaba encendido (y se bajó de plan) se puede guardar lo demás: no se envía igual
    if (patch.whatsapp && !current.settings.whatsapp) await assertFeature(db.pool, req.user.orgId, 'avisos_whatsapp', clockNow());
    await db.pool.query('UPDATE organizations SET notify = $2, timezone = coalesce($3, timezone) WHERE id = $1', [
      req.user.orgId, { ...current.settings, ...patch }, timezone ?? null,
    ]);
    return settings(req.user.orgId);
  });

  // Cada prueba puede costar un mensaje real: pocas por minuto.
  app.post('/notifications/test', { ...manage, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const body = z.object({ channel: z.enum(['email', 'whatsapp']), phone: z.string().max(40).optional() }).parse(req.body);
    if (body.channel === 'whatsapp') await assertFeature(db.pool, req.user.orgId, 'avisos_whatsapp', clockNow());
    const u = (
      await db.pool.query('SELECT u.email, o.name FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = $1', [req.user.sub])
    ).rows[0];
    const to = body.channel === 'email' ? (u.email as string) : normalizePhone(body.phone, notifier.messenger.defaultCountry);
    if (!to) throw new AppError('BAD_REQUEST', 'Escribe un número de celular válido.');
    return toLog(await notifier.sendTest(req.user.orgId, u.name, body.channel, to));
  });

  app.get('/notifications', manage, async (req) => {
    const q = paging.parse(req.query);
    const { rows } = await db.pool.query('SELECT * FROM notifications WHERE org_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3', [
      req.user.orgId, q.pageSize, (q.page - 1) * q.pageSize,
    ]);
    return { items: rows.map(toLog) };
  });
}
