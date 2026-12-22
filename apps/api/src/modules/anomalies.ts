import { ANOMALY_RULES, dropPoints, isSpike, resolvePolicy, sortAnomalies, type Anomaly } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';

const DAY = 86_400_000;
const money = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;

/** Revisa las reglas de ANOMALY_RULES sobre los datos de una organización. Solo lee. */
export async function detectAnomalies(db: Db, clock: Clock, orgId: string): Promise<Anomaly[]> {
  const now = clock.now();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const R = ANOMALY_RULES;
  const o = (await db.pool.query('SELECT policy FROM organizations WHERE id = $1', [orgId])).rows[0];
  const grace = resolvePolicy(o.policy).graceMinutes;
  const q = (sql: string, params: unknown[]) => db.pool.query(sql, params).then((r) => r.rows);
  const [repeated, piled, old, sites, spike, cost] = await Promise.all([
    q(
      `SELECT a.id, a.name, a.code, count(*) n FROM incidents i JOIN assets a ON a.id = i.asset_id
        WHERE i.org_id = $1 AND i.opened_at >= $2 GROUP BY a.id, a.name, a.code HAVING count(*) >= $3 ORDER BY n DESC, a.code LIMIT 10`,
      [orgId, ago(R.incidencias_repetidas.days), R.incidencias_repetidas.min]),
    q(
      `SELECT b.id, b.full_name, count(*) n FROM loans l JOIN borrowers b ON b.id = l.borrower_id
        WHERE l.org_id = $1 AND l.returned_at IS NULL AND l.due_at + INTERVAL ($2) MINUTE < $3
        GROUP BY b.id, b.full_name HAVING count(*) >= $4 ORDER BY n DESC, b.full_name LIMIT 10`,
      [orgId, grace, now, R.vencidos_acumulados.min]),
    q(`SELECT count(*) n FROM loans WHERE org_id = $1 AND returned_at IS NULL AND due_at < $2`, [orgId, ago(R.vencido_hace_mucho.days)]),
    // A tiempo por sede: últimos 30 días frente a los 60 anteriores
    q(
      `SELECT s.id, s.name,
              CAST(count(CASE WHEN l.checked_out_at >= $2 THEN 1 END) AS SIGNED) n1,
              CAST(count(CASE WHEN l.checked_out_at >= $2 AND coalesce(l.returned_at, $4) <= l.due_at + INTERVAL ($5) MINUTE THEN 1 END) AS SIGNED) ok1,
              CAST(count(CASE WHEN l.checked_out_at < $2 THEN 1 END) AS SIGNED) n0,
              CAST(count(CASE WHEN l.checked_out_at < $2 AND coalesce(l.returned_at, $4) <= l.due_at + INTERVAL ($5) MINUTE THEN 1 END) AS SIGNED) ok0
         FROM loans l JOIN sites s ON s.id = l.site_id
        WHERE l.org_id = $1 AND l.checked_out_at >= $3 AND l.checked_out_at <= $4 GROUP BY s.id, s.name`,
      [orgId, ago(R.caida_a_tiempo.recentDays), ago(R.caida_a_tiempo.recentDays + R.caida_a_tiempo.previousDays), now, grace]),
    q(
      `SELECT CAST(count(CASE WHEN checked_out_at >= $2 THEN 1 END) AS SIGNED) recent,
              CAST(count(CASE WHEN checked_out_at < $2 THEN 1 END) AS SIGNED) base
         FROM loans WHERE org_id = $1 AND checked_out_at >= $3 AND checked_out_at <= $4`,
      [orgId, new Date(now.getTime() - R.pico_de_prestamos.hours * 3_600_000), ago(R.pico_de_prestamos.baselineDays + 1), now]),
    q(
      `SELECT CAST(coalesce(sum(CASE WHEN closed_at >= $2 THEN cost END), 0) AS DOUBLE) recent,
              CAST(coalesce(sum(CASE WHEN closed_at < $2 THEN cost END), 0) AS DOUBLE) base
         FROM maintenance WHERE org_id = $1 AND closed_at >= $3 AND closed_at <= $4`,
      [orgId, ago(R.costo_mantenimiento.recentDays), ago(R.costo_mantenimiento.recentDays + R.costo_mantenimiento.previousMonths * 30), now]),
  ]);

  const out: Anomaly[] = [];
  for (const a of repeated) {
    out.push({
      kind: 'incidencias_repetidas', severity: 'media', link: { page: 'activos', id: a.id },
      title: `${a.name} (${a.code}) tuvo ${a.n} incidencias`,
      detail: `En los últimos ${R.incidencias_repetidas.days} días. Puede convenir revisarlo a fondo o reemplazarlo.`,
    });
  }
  for (const b of piled) {
    out.push({
      kind: 'vencidos_acumulados', severity: 'alta', link: { page: 'personas', id: b.id },
      title: `${b.full_name} tiene ${b.n} préstamos vencidos`,
      detail: 'Todos siguen afuera. Conviene hablar con esa persona antes de prestarle más.',
    });
  }
  const oldCount = Number(old[0]?.n ?? 0);
  if (oldCount) {
    out.push({
      kind: 'vencido_hace_mucho', severity: 'alta', link: { page: 'prestamos' },
      title: oldCount === 1 ? '1 préstamo vencido hace más de un mes' : `${oldCount} préstamos vencidos hace más de un mes`,
      detail: 'Pueden estar perdidos. Revisa si hay que reportarlos como pérdida.',
    });
  }
  for (const s of sites) {
    const C = R.caida_a_tiempo;
    if (s.n1 < C.minLoans || s.n0 < C.minLoans) continue;
    const before = s.ok0 / s.n0;
    const recent = s.ok1 / s.n1;
    const drop = dropPoints(before, recent);
    if (drop < C.points) continue;
    out.push({
      kind: 'caida_a_tiempo', severity: 'media', link: { page: 'informes' },
      title: `En ${s.name} bajaron las devoluciones a tiempo`,
      detail: `${Math.round(recent * 100)} % en los últimos ${C.recentDays} días, frente a ${Math.round(before * 100)} % antes (${drop} puntos menos).`,
    });
  }
  const recent = Number(spike[0]?.recent ?? 0);
  const avg = Number(spike[0]?.base ?? 0) / R.pico_de_prestamos.baselineDays;
  if (isSpike(recent, avg)) {
    out.push({
      kind: 'pico_de_prestamos', severity: 'media', link: { page: 'prestamos' },
      title: `${recent} préstamos en las últimas 24 horas`,
      detail: `El promedio del último mes es de ${avg.toFixed(1).replace('.', ',')} al día. Si no esperabas tanto movimiento, revísalo.`,
    });
  }
  const c = cost[0] ?? { recent: 0, base: 0 };
  const monthly = Number(c.base) / R.costo_mantenimiento.previousMonths;
  if (monthly > 0 && Number(c.recent) >= R.costo_mantenimiento.times * monthly) {
    out.push({
      kind: 'costo_mantenimiento', severity: 'media', link: { page: 'informes' },
      title: 'El costo de mantenimiento subió',
      detail: `${money(Number(c.recent))} en los últimos ${R.costo_mantenimiento.recentDays} días; el promedio mensual venía en ${money(monthly)}.`,
    });
  }
  return sortAnomalies(out);
}
