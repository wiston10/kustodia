import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auditLabel, LOSS_KINDS, SITE_KPIS, siteKpis, sumCounts, type SiteComparison, type SiteCounts, type SiteKpiRow, REPORT_LABEL, REPORT_TYPES, resolvePolicy, RETIRE_LABEL, type Metrics, type ReportType, type RetireKind } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { toPdf, toXlsx, type Column, type TableDoc } from '../lib/documents';
import { AppError } from '../lib/errors';
import { bucketOf, bucketsBetween, type Bucket } from '../lib/zoned';
import { ROLES } from '../plugins/auth';
import { assertFeature } from './entitlements';

const DAY = 86_400_000;

/** Agrupa los préstamos por día, semana o mes local; los periodos sin préstamos también salen, en cero. */
function byPeriod(rows: Array<{ at: Date; late: unknown }>, from: Date, to: Date, tz: string, bucket: Bucket) {
  const out = new Map(bucketsBetween(from, to, tz, bucket).map((start) => [start, { start, loans: 0, late: 0 }]));
  for (const r of rows) {
    const p = out.get(bucketOf(r.at, tz, bucket));
    if (!p) continue;
    p.loans++;
    if (Number(r.late)) p.late++;
  }
  return [...out.values()];
}
const MAX_ROWS = { xlsx: 20_000, pdf: 3_000 };

const rangeQuery = z.object({
  days: z.coerce.number().int().min(1).max(1100).default(90),
  siteId: z.string().uuid().optional(),
});

const STATUS: Record<string, string> = { disponible: 'Disponible', prestado: 'Prestado', mantenimiento: 'Mantenimiento', traslado: 'En traslado', baja: 'De baja' };
const CONDITION: Record<string, string> = { bueno: 'Bueno', regular: 'Regular', danado: 'Dañado' };

/**
 * Cuenta por sede lo que necesitan los indicadores (ver SITE_KPIS en shared). Agrupa por la sede del activo; los
 * préstamos, por la sede desde donde se entregaron. Los activos sin sede salen en una fila aparte.
 */
export async function compareSites(db: Db, clock: Clock, orgId: string, days: number): Promise<SiteComparison> {
  const o = (await db.pool.query('SELECT policy FROM organizations WHERE id = $1', [orgId])).rows[0];
  const org = { grace: resolvePolicy(o.policy).graceMinutes };
  const now = clock.now();
  const from = new Date(now.getTime() - days * DAY);
  const p = [orgId, from, now];
  const [sites, assets, loans, overdue, incidents, maint, losses] = await Promise.all([
    db.pool.query('SELECT id, name FROM sites WHERE org_id = $1 ORDER BY name', [orgId]),
    db.pool.query(
      `SELECT site_id, count(*) n, CAST(count(CASE WHEN status IN ('disponible','prestado') THEN 1 END) AS SIGNED) usable,
              CAST(coalesce(sum(value), 0) AS DOUBLE) val
         FROM assets WHERE org_id = $1 AND status <> 'baja' GROUP BY site_id`, [orgId]),
    // Horas en préstamo dentro del periodo (lo que se prestó antes y siguió afuera también cuenta, solo su parte)
    db.pool.query(
      `SELECT l.site_id,
              CAST(count(CASE WHEN l.checked_out_at >= $2 THEN 1 END) AS SIGNED) n,
              CAST(count(CASE WHEN l.checked_out_at >= $2 AND coalesce(l.returned_at, $3) > l.due_at + INTERVAL ($4) MINUTE THEN 1 END) AS SIGNED) late,
              CAST(coalesce(sum(TIMESTAMPDIFF(SECOND, GREATEST(l.checked_out_at, $2), LEAST(coalesce(l.returned_at, $3), $3))), 0) / 3600 AS DOUBLE) hours
         FROM loans l
        WHERE l.org_id = $1 AND l.checked_out_at <= $3 AND (l.returned_at IS NULL OR l.returned_at >= $2)
        GROUP BY l.site_id`, [...p, org.grace]),
    db.pool.query(
      `SELECT site_id, count(*) n FROM loans WHERE org_id = $1 AND returned_at IS NULL AND due_at + INTERVAL ($2) MINUTE < $3 GROUP BY site_id`,
      [orgId, org.grace, now]),
    db.pool.query(
      `SELECT a.site_id,
              CAST(count(CASE WHEN i.status IN ('abierta','en_curso') THEN 1 END) AS SIGNED) open,
              CAST(count(CASE WHEN i.closed_at >= $2 AND i.closed_at <= $3 THEN 1 END) AS SIGNED) closed,
              CAST(avg(CASE WHEN i.closed_at >= $2 AND i.closed_at <= $3 THEN TIMESTAMPDIFF(SECOND, i.opened_at, i.closed_at) / 3600 END) AS DOUBLE) hours
         FROM incidents i JOIN assets a ON a.id = i.asset_id WHERE i.org_id = $1 GROUP BY a.site_id`, p),
    db.pool.query(
      `SELECT a.site_id, CAST(coalesce(sum(m.cost), 0) AS DOUBLE) cost FROM maintenance m JOIN assets a ON a.id = m.asset_id
        WHERE m.org_id = $1 AND m.closed_at >= $2 AND m.closed_at <= $3 GROUP BY a.site_id`, p),
    db.pool.query(
      `SELECT site_id, CAST(coalesce(sum(value), 0) AS DOUBLE) val FROM assets
        WHERE org_id = $1 AND status = 'baja' AND retire_kind = ANY($4) AND retired_at >= $2 AND retired_at <= $3 GROUP BY site_id`, [...p, LOSS_KINDS]),
  ]);
  const by = (rows: any[]) => new Map(rows.map((r) => [r.site_id ?? null, r]));
  const [A, L, O, I, M, X] = [assets, loans, overdue, incidents, maint, losses].map((r) => by(r.rows));
  const counts = (id: string | null): SiteCounts & { closedIncidents: number } => {
    const a = A.get(id), l = L.get(id), i = I.get(id);
    return {
      assets: Number(a?.n ?? 0), usable: Number(a?.usable ?? 0), inventoryValue: Number(a?.val ?? 0),
      loans: Number(l?.n ?? 0), late: Number(l?.late ?? 0), loanHours: Number(l?.hours ?? 0),
      overdueNow: Number(O.get(id)?.n ?? 0),
      openIncidents: Number(i?.open ?? 0), closedIncidents: Number(i?.closed ?? 0), resolutionHours: i?.hours ?? null,
      maintenanceCost: Number(M.get(id)?.cost ?? 0), lossValue: Number(X.get(id)?.val ?? 0),
    };
  };
  const hours = (now.getTime() - from.getTime()) / 3_600_000;
  const ids: Array<{ id: string | null; name: string }> = sites.rows.map((s) => ({ id: s.id, name: s.name }));
  const orphan = counts(null);
  if (orphan.assets || orphan.loans || orphan.openIncidents || orphan.lossValue) ids.push({ id: null, name: 'Sin sede' });
  const all = ids.map((s) => ({ s, c: counts(s.id) }));
  const rows: SiteKpiRow[] = all.map(({ s, c }) => ({ siteId: s.id, name: s.name, values: siteKpis(c, hours) }));
  return {
    from: from.toISOString(), to: now.toISOString(), days,
    sites: rows,
    total: { siteId: null, name: 'Toda la organización', values: siteKpis(sumCounts(all.map((x) => x.c)), hours) },
    definitions: SITE_KPIS,
  };
}

export async function reportRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  const orgOf = async (orgId: string) => {
    const o = (await db.pool.query('SELECT name, timezone, policy FROM organizations WHERE id = $1', [orgId])).rows[0];
    return { name: o.name as string, tz: o.timezone as string, grace: resolvePolicy(o.policy).graceMinutes };
  };

  app.get('/metrics', { preHandler: app.requireAuth(ROLES.read) }, async (req): Promise<Metrics> => {
    const { days, siteId } = rangeQuery.parse(req.query);
    const orgId = req.user.orgId;
    const org = await orgOf(orgId);
    const now = clock.now();
    const from = new Date(now.getTime() - days * DAY);
    const bucket: Bucket = days <= 31 ? 'day' : days <= 190 ? 'week' : 'month';
    // Un préstamo cuenta como tarde si pasó la gracia, lo hayan devuelto ya o no.
    const base = `
      WITH l AS (
        SELECT l.*, a.category_id, a.code, a.name AS asset_name,
               coalesce(l.returned_at, $3) > l.due_at + INTERVAL ($5) MINUTE AS late
          FROM loans l JOIN assets a ON a.id = l.asset_id
         WHERE l.org_id = $1 AND l.checked_out_at >= $2 AND l.checked_out_at <= $3 AND ($4 IS NULL OR l.site_id = $4))`;
    const p = [orgId, from, now, siteId ?? null, org.grace];
    const [totals, periods, top, cats, sites, maint, losses] = await Promise.all([
      db.pool.query(
        `${base} SELECT count(*) loans, CAST(count(CASE WHEN late THEN 1 END) AS SIGNED) late,
                CAST(avg(CASE WHEN returned_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, checked_out_at, returned_at) / 3600 END) AS DOUBLE) hours FROM l`, p),
      db.pool.query(
        `${base} SELECT checked_out_at AS at, late FROM l`, p),
      db.pool.query(
        `${base} SELECT asset_id AS id, code, asset_name AS name, count(*) loans,
                CAST(round(sum(TIMESTAMPDIFF(SECOND, checked_out_at, coalesce(returned_at, $3))) / 3600) AS SIGNED) hours
           FROM l GROUP BY 1,2,3 ORDER BY loans DESC, hours DESC, code LIMIT 10`, p),
      db.pool.query(
        `${base} SELECT coalesce(c.name, 'Sin categoría') AS name, count(*) loans, CAST(count(CASE WHEN late THEN 1 END) AS SIGNED) late
           FROM l LEFT JOIN asset_categories c ON c.id = l.category_id GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`, p),
      db.pool.query(
        `${base} SELECT s.id, s.name, (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.status <> 'baja') AS assets,
                count(l.id) loans, CAST(count(CASE WHEN l.late THEN l.id END) AS SIGNED) late
           FROM sites s LEFT JOIN l ON l.site_id = s.id
          WHERE s.org_id = $1 AND ($4 IS NULL OR s.id = $4) GROUP BY s.id ORDER BY loans DESC, s.name`, p),
      db.pool.query(
        `SELECT CAST(coalesce(sum(m.cost), 0) AS DOUBLE) cost FROM maintenance m JOIN assets a ON a.id = m.asset_id
          WHERE m.org_id = $1 AND m.closed_at >= $2 AND m.closed_at <= $3 AND ($4 IS NULL OR a.site_id = $4)`, p.slice(0, 4)),
      db.pool.query(
        `SELECT id, code, name, retire_kind AS kind, CAST(value AS DOUBLE) AS value, retired_at AS at FROM assets
          WHERE org_id = $1 AND status = 'baja' AND retire_kind = ANY($5) AND retired_at >= $2 AND retired_at <= $3 AND ($4 IS NULL OR site_id = $4)
          ORDER BY retired_at DESC`, [...p.slice(0, 4), LOSS_KINDS]),
    ]);
    const t = totals.rows[0];
    return {
      from: from.toISOString(),
      to: now.toISOString(),
      bucket,
      totals: {
        loans: t.loans, late: t.late, avgHours: t.hours, maintenanceCost: maint.rows[0].cost,
        losses: losses.rows.length, lossValue: losses.rows.reduce((s, r) => s + (r.value ?? 0), 0),
      },
      periods: byPeriod(periods.rows, from, now, org.tz, bucket),
      topAssets: top.rows,
      categories: cats.rows,
      sites: sites.rows,
      losses: losses.rows.slice(0, 50).map((r) => ({ ...r, at: r.at.toISOString() })),
    };
  });

  /** Indicadores comparados entre sedes. */
  app.get('/metrics/sites', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { days } = rangeQuery.parse(req.query);
    return compareSites(db, clock, req.user.orgId, days);
  });

  async function build(type: ReportType, orgId: string, days: number, siteId: string | undefined, limit: number): Promise<TableDoc> {
    const org = await orgOf(orgId);
    const now = clock.now();
    const from = new Date(now.getTime() - days * DAY);
    const fmt = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: org.tz });
    const when = (d: Date | null) => (d ? fmt.format(d).replace(/\s/g, ' ') : null);
    const site = siteId ?? null;
    const query = async (sql: string, params: unknown[]) => (await db.pool.query(`${sql} LIMIT ${limit + 1}`, params)).rows;
    let columns: Column[];
    let rows: any[];
    let map: (r: any) => Array<string | number | null>;
    let ranged = true;

    if (type === 'sedes') {
      const cmp = await compareSites(db, clock, orgId, days);
      const unit = { percent: ' (%)', hours: ' (horas)', money: '', count: '' } as const;
      columns = [{ label: 'Sede', width: 14 }, ...cmp.definitions.map((d): Column => ({ label: `${d.label}${unit[d.unit]}`, width: 9, kind: d.unit === 'money' ? 'money' : 'number' }))];
      rows = [...cmp.sites, cmp.total];
      const cell = (u: string, v: number | null) => (v === null ? null : u === 'percent' ? Math.round(v * 100) : u === 'hours' ? Math.round(v) : v);
      map = (r: SiteKpiRow) => [r.name, ...cmp.definitions.map((d) => cell(d.unit, r.values[d.key]))];
    } else if (type === 'inventario') {
      ranged = false;
      columns = [
        { label: 'Código', width: 8 }, { label: 'Nombre', width: 16 }, { label: 'Categoría', width: 10 }, { label: 'Sede', width: 10 }, { label: 'Ubicación', width: 10 },
        { label: 'Marca y modelo', width: 11 }, { label: 'Serial', width: 9 }, { label: 'Estado', width: 10 }, { label: 'Condición', width: 7 }, { label: 'Valor', width: 8, kind: 'money' }, { label: 'Lo tiene', width: 12 },
      ];
      rows = await query(
        `SELECT a.*, CAST(a.value AS DOUBLE) AS val, c.name AS cat, s.name AS site, b.full_name AS holder FROM assets a
           LEFT JOIN asset_categories c ON c.id = a.category_id LEFT JOIN sites s ON s.id = a.site_id
           LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL LEFT JOIN borrowers b ON b.id = l.borrower_id
          WHERE a.org_id = $1 AND ($2 IS NULL OR a.site_id = $2) ORDER BY a.code`, [orgId, site]);
      map = (r) => [r.code, r.name, r.cat, r.site, r.location, [r.brand, r.model].filter(Boolean).join(' '), r.serial,
        r.status === 'baja' && r.retire_kind ? `De baja: ${RETIRE_LABEL[r.retire_kind as RetireKind]}` : STATUS[r.status], CONDITION[r.condition], r.val, r.holder];
    } else if (type === 'prestamos' || type === 'vencidos') {
      ranged = type === 'prestamos';
      columns = [
        { label: 'Activo', width: 14 }, { label: 'Código', width: 8 }, { label: 'Persona', width: 14 }, { label: 'Documento', width: 9 }, { label: 'Teléfono', width: 9 }, { label: 'Sede', width: 9 },
        { label: 'Entregado', width: 10 }, { label: 'Vence', width: 10 }, { label: 'Devuelto', width: 10 }, { label: 'Situación', width: 9 },
      ];
      rows = await query(
        `SELECT l.*, a.name, a.code, b.full_name, b.code AS bcode, b.phone, s.name AS site,
                coalesce(l.returned_at, $4) > l.due_at + INTERVAL ($5) MINUTE AS late
           FROM loans l JOIN assets a ON a.id = l.asset_id JOIN borrowers b ON b.id = l.borrower_id LEFT JOIN sites s ON s.id = l.site_id
          WHERE l.org_id = $1 AND ($2 IS NULL OR l.site_id = $2)
            AND ${ranged ? 'l.checked_out_at >= $3' : 'l.returned_at IS NULL AND l.due_at < $4 AND $3 IS NOT NULL'}
          ORDER BY ${ranged ? 'l.checked_out_at DESC' : 'l.due_at'}`, [orgId, site, from, now, org.grace]);
      map = (r) => [r.name, r.code, r.full_name, r.bcode, r.phone, r.site, when(r.checked_out_at), when(r.due_at), when(r.returned_at),
        r.returned_at ? (r.late ? 'Devuelto tarde' : 'A tiempo') : r.due_at < now ? 'Vencido' : 'En uso'];
    } else if (type === 'mantenimiento') {
      columns = [
        { label: 'Activo', width: 13 }, { label: 'Código', width: 8 }, { label: 'Tipo', width: 8 }, { label: 'Motivo', width: 18 }, { label: 'Taller', width: 10 },
        { label: 'Entró', width: 10 }, { label: 'Salió', width: 10 }, { label: 'Qué se hizo', width: 18 }, { label: 'Costo', width: 8, kind: 'money' },
      ];
      rows = await query(
        `SELECT m.*, CAST(m.cost AS DOUBLE) AS cost, a.name, a.code FROM maintenance m JOIN assets a ON a.id = m.asset_id
          WHERE m.org_id = $1 AND ($2 IS NULL OR a.site_id = $2) AND (m.opened_at >= $3 OR m.closed_at IS NULL OR m.closed_at >= $3) ORDER BY m.opened_at DESC`, [orgId, site, from]);
      map = (r) => [r.name, r.code, r.kind === 'preventivo' ? 'Preventivo' : 'Correctivo', r.reason, r.provider, when(r.opened_at), when(r.closed_at) ?? 'En curso', r.resolution, r.cost];
    } else {
      columns = [{ label: 'Fecha', width: 10 }, { label: 'Quién', width: 14 }, { label: 'Qué hizo', width: 18 }, { label: 'Detalle', width: 36 }, { label: 'IP', width: 10 }];
      rows = await query('SELECT * FROM audit_log WHERE org_id = $1 AND at >= $2 ORDER BY id DESC', [orgId, from]);
      map = (r) => [when(r.at), r.actor_name, auditLabel(r.action), Object.entries(r.data).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ').slice(0, 500), r.ip];
    }
    const cut = rows.length > limit;
    const siteName = siteId && type !== 'auditoria' && type !== 'sedes' ? (await db.pool.query('SELECT name FROM sites WHERE id = $1 AND org_id = $2', [siteId, orgId])).rows[0]?.name : null;
    return {
      title: `${REPORT_LABEL[type]} · ${org.name}`,
      subtitle: [siteName, ranged ? `Últimos ${days} días` : null, `Generado el ${when(now)}`, cut ? `Se muestran las primeras ${limit} filas: usa un periodo más corto o una sede` : null].filter(Boolean).join(' · '),
      columns,
      rows: rows.slice(0, limit).map(map),
    };
  }

  app.get('/reports/:type', { preHandler: app.requireAuth(ROLES.read), config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { type } = z.object({ type: z.enum(REPORT_TYPES) }).parse(req.params);
    const q = rangeQuery.extend({ format: z.enum(['xlsx', 'pdf']).default('xlsx') }).parse(req.query);
    if (type === 'auditoria' && !ROLES.manage.includes(req.user.role)) throw new AppError('FORBIDDEN', 'Solo administradores pueden ver la auditoría.');
    if (type === 'auditoria') await assertFeature(db.pool, req.user.orgId, 'auditoria_exportacion', clock.now());
    if (type === 'sedes') await assertFeature(db.pool, req.user.orgId, 'multisede', clock.now());
    const doc = await build(type, req.user.orgId, q.days, q.siteId, MAX_ROWS[q.format]);
    const file = q.format === 'xlsx' ? await toXlsx(doc) : await toPdf(doc);
    return reply
      .header('content-type', q.format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf')
      .header('content-disposition', `attachment; filename="kustodia-${type}.${q.format}"`)
      .header('cache-control', 'no-store')
      .send(file);
  });
}
