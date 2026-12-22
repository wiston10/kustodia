import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { bucketOf, localDay, localHour } from '../lib/zoned';
import { detectAnomalies } from './anomalies';
import { hasFeature } from './entitlements';
import type { Notifier } from './notifications';
import { compareSites } from './reports';

const DAY = 86_400_000;
const pct = (v: number | null) => (v === null ? 'sin datos' : `${Math.round(v * 100)} %`);
const dayFmt = (d: Date, tz: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', timeZone: tz }).format(d);

/** El resumen de los últimos 7 días, en texto. Sin IA: solo cuenta y aplica las reglas de anomalías. */
export async function buildDigest(db: Db, clock: Clock, orgId: string, appUrl: string) {
  const now = clock.now();
  const o = (await db.pool.query('SELECT name, timezone FROM organizations WHERE id = $1', [orgId])).rows[0];
  const [cmp, anomalies, extra] = await Promise.all([
    compareSites(db, clock, orgId, 7),
    detectAnomalies(db, clock, orgId),
    db.pool.query(
      `SELECT (SELECT count(*) FROM incidents WHERE org_id = $1 AND opened_at >= $2) AS new_incidents,
              (SELECT count(*) FROM requests WHERE org_id = $1 AND status = 'pendiente') AS pending`,
      [orgId, new Date(now.getTime() - 7 * DAY)]
    ),
  ]);
  const t = cmp.total.values;
  const e = extra.rows[0];
  const lines = [
    `Así fue la semana del ${dayFmt(new Date(now.getTime() - 7 * DAY), o.timezone)} al ${dayFmt(now, o.timezone)} en ${o.name}:`,
    `- Préstamos entregados: ${t.loans}${t.loans ? ` (${pct(t.onTime)} a tiempo)` : ''}`,
    `- Vencidos hoy: ${t.overdueNow}`,
    `- Incidencias abiertas: ${t.openIncidents} (nuevas esta semana: ${Number(e.new_incidents)})`,
    `- Solicitudes esperando respuesta: ${Number(e.pending)}`,
    `- Disponibilidad hoy: ${pct(t.availability)}`,
  ];
  if (cmp.sites.length > 1) {
    lines.push('', 'Por sede:', ...cmp.sites.map((s) => `- ${s.name}: ${s.values.loans} préstamos, ${s.values.overdueNow} vencidos hoy, disponibilidad ${pct(s.values.availability)}`));
  }
  lines.push('', anomalies.length ? 'Fuera de lo normal:' : 'Nada fuera de lo normal esta semana.', ...anomalies.map((a) => `- ${a.title}. ${a.detail}`));
  lines.push('', `Más detalle en ${appUrl}/asistente`, 'Para dejar de recibir este resumen, apágalo en Ajustes › Integraciones.');
  return { subject: `Resumen semanal de ${o.name}`, body: lines.join('\n'), anomalies: anomalies.length };
}

/**
 * Una vez por semana (desde el lunes a las 7 de la mañana, hora local) manda el resumen al dueño y los administradores
 * de las organizaciones que lo encendieron y cuyo plan incluye el asistente.
 */
export async function runWeeklyDigest(db: Db, clock: Clock, notifier: Notifier) {
  const now = clock.now();
  const { rows } = await db.pool.query('SELECT id, timezone, digest_sent_on FROM organizations WHERE weekly_digest AND is_active');
  for (const o of rows) {
    const week = bucketOf(now, o.timezone, 'week');
    const sent = o.digest_sent_on ? (typeof o.digest_sent_on === 'string' ? o.digest_sent_on.slice(0, 10) : localDay(new Date(o.digest_sent_on), 'UTC')) : null;
    if (sent && sent >= week) continue;
    if (localDay(now, o.timezone) === week && localHour(now, o.timezone) < 7) continue;
    if (!(await hasFeature(db.pool, o.id, 'asistente', now))) continue;
    // Se marca primero: si dos procesos llegan a la vez, solo uno lo manda
    const claimed = await db.pool.query('UPDATE organizations SET digest_sent_on = $2 WHERE id = $1 AND (digest_sent_on IS NULL OR digest_sent_on < $2)', [o.id, week]);
    if (!claimed.rowCount) continue;
    const d = await buildDigest(db, clock, o.id, notifier.appUrl);
    const staff = await db.pool.query(`SELECT id, name, email FROM users WHERE org_id = $1 AND role IN ('owner','admin') AND is_active`, [o.id]);
    for (const u of staff.rows) {
      await notifier.digestEmail({ orgId: o.id, recipient: u.email, subject: d.subject, body: `Hola, ${u.name}.\n${d.body}`, key: `resumen:${o.id}:${week}:${u.id}` });
    }
  }
}
