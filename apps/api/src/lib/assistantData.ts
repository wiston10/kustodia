import type { Db } from '../db/db';
import type { Clock } from './clock';
import { SITE_KPIS } from '@kustodia/shared';
import { detectAnomalies } from '../modules/anomalies';
import type { InsightService } from '../modules/insights';
import { compareSites } from '../modules/reports';

// El cotejamiento utf8mb4_unicode_ci ya compara sin mayúsculas ni tildes
const plain = (sql: string) => `(${sql})`;
const words = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, 8);

/**
 * Consultas de solo lectura del asistente. Siempre filtran por la organización de quien pregunta y no
 * devuelven documentos, teléfonos, correos, fotos ni notas: lo que sale de aquí puede ir al proveedor de IA.
 */
export function createAssistantData(db: Db, clock: Clock, insights: InsightService) {
  return (orgId: string, tz: string) => {
    const fmt = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
    const when = (d: Date | null) => (d ? fmt.format(d).replace(/\s/g, ' ') : null);
    const match = (cols: string, text: string, from: number) => {
      const w = words(text);
      return { sql: w.map((_, i) => `AND ${plain(cols)} LIKE '%' || $${from + i} || '%'`).join(' '), params: w };
    };
    const loanRow = (r: any) => ({
      activo: r.name, codigo: r.code, persona: r.full_name, grupo: r.group_name, entregado: when(r.checked_out_at), vence: when(r.due_at),
      devuelto: when(r.returned_at), vencido: !r.returned_at && r.due_at < clock.now(),
    });
    const LOANS = `SELECT l.*, a.name, a.code, b.full_name, b.group_name FROM loans l JOIN assets a ON a.id = l.asset_id JOIN borrowers b ON b.id = l.borrower_id WHERE l.org_id = $1`;

    return {
      async activos(text: string, status?: string) {
        const m = match("concat_ws(' ', a.name, a.code, a.serial, a.brand, a.model, a.location, c.name)", text, 3);
        const { rows } = await db.pool.query(
          `SELECT a.name, a.code, a.status, a.location, c.name AS cat, s.name AS site, b.full_name, l.due_at, count(*) OVER () AS total
             FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id LEFT JOIN sites s ON s.id = a.site_id
             LEFT JOIN loans l ON l.asset_id = a.id AND l.returned_at IS NULL LEFT JOIN borrowers b ON b.id = l.borrower_id
            WHERE a.org_id = $1 AND ($2 IS NULL OR a.status = $2) ${m.sql} ORDER BY length(a.name), a.code LIMIT 20`,
          [orgId, status ?? null, ...m.params]
        );
        return {
          total: rows[0]?.total ?? 0,
          activos: rows.map((r) => ({
            nombre: r.name, codigo: r.code, estado: r.status, categoria: r.cat, sede: r.site, ubicacion: r.location,
            lo_tiene: r.full_name, vence: when(r.due_at), vencido: r.due_at ? r.due_at < clock.now() : false,
          })),
        };
      },
      async prestamos(filter: 'abiertos' | 'vencidos' | 'devueltos', text = '') {
        const m = match("concat_ws(' ', a.name, a.code, b.full_name, b.group_name)", text, 3);
        const where = { abiertos: 'l.returned_at IS NULL AND $2 IS NOT NULL', vencidos: 'l.returned_at IS NULL AND l.due_at < $2', devueltos: 'l.returned_at <= $2' }[filter];
        const { rows } = await db.pool.query(
          `SELECT q.*, count(*) OVER () AS total FROM (${LOANS} AND ${where} ${m.sql}) q ORDER BY ${filter === 'devueltos' ? 'returned_at DESC' : 'due_at'} LIMIT 25`,
          [orgId, clock.now(), ...m.params]
        );
        return { total: rows[0]?.total ?? 0, prestamos: rows.map(loanRow) };
      },
      async historial(code: string) {
        const { rows } = await db.pool.query(`${LOANS} AND upper(a.code) = upper($2) ORDER BY l.checked_out_at DESC LIMIT 15`, [orgId, code.trim()]);
        return { prestamos: rows.map(loanRow) };
      },
      async resumen() {
        const now = clock.now();
        const [a, l] = await Promise.all([
          db.pool.query('SELECT status, count(*) n FROM assets WHERE org_id = $1 GROUP BY 1', [orgId]),
          db.pool.query(
            `SELECT CAST(count(CASE WHEN returned_at IS NULL THEN 1 END) AS SIGNED) abiertos, CAST(count(CASE WHEN returned_at IS NULL AND due_at < $2 THEN 1 END) AS SIGNED) vencidos,
                    CAST(count(CASE WHEN checked_out_at >= $2 - INTERVAL 30 DAY THEN 1 END) AS SIGNED) ultimos_30_dias FROM loans WHERE org_id = $1`, [orgId, now]),
        ]);
        return { activos: Object.fromEntries(a.rows.map((r) => [r.status, r.n])), prestamos: l.rows[0] };
      },
      async riesgos() {
        const r = await insights.loansAtRisk(orgId);
        return {
          tasa_general_de_retraso: r.orgLateRate,
          prestamos: r.loans.slice(0, 15).map((x) => ({ activo: x.assetName, codigo: x.assetCode, persona: x.borrowerName, nivel: x.level, puede_perderse: x.mayBeLost, motivos: x.reasons, vence: when(new Date(x.dueAt)) })),
        };
      },
      async compras() {
        const r = await insights.purchases(orgId);
        return { dias_analizados: r.days, categorias: r.items.slice(0, 20) };
      },
      /** Lo fuera de lo normal según reglas fijas (ANOMALY_RULES). */
      async anomalias() {
        return { anomalias: (await detectAnomalies(db, clock, orgId)).map((a) => ({ gravedad: a.severity, que: a.title, detalle: a.detail })) };
      },
      async incidencias() {
        const { rows } = await db.pool.query(
          `SELECT i.number, i.kind, i.severity, i.status, i.title, i.due_at, a.name, a.code, u.name AS assignee, count(*) OVER () AS total
             FROM incidents i JOIN assets a ON a.id = i.asset_id LEFT JOIN users u ON u.id = i.assigned_to
            WHERE i.org_id = $1 AND i.status IN ('abierta','en_curso') ORDER BY i.due_at LIMIT 20`,
          [orgId]
        );
        return {
          total: rows[0]?.total ?? 0,
          incidencias: rows.map((r) => ({
            numero: `INC-${r.number}`, tipo: r.kind, gravedad: r.severity, estado: r.status, titulo: r.title, activo: r.name, codigo: r.code,
            a_cargo: r.assignee, fecha_limite: when(r.due_at), atrasada: r.due_at < clock.now(),
          })),
        };
      },
      /** Indicadores por sede de los últimos `dias` días, con la definición de cada uno. */
      async sedes(dias: number) {
        const c = await compareSites(db, clock, orgId, dias);
        return {
          dias,
          definiciones: SITE_KPIS.map((k) => ({ indicador: k.key, nombre: k.label, unidad: k.unit, que_mide: k.definition })),
          sedes: [...c.sites, c.total].map((s) => ({ sede: s.name, ...s.values })),
        };
      },
    };
  };
}
export type AssistantData = ReturnType<ReturnType<typeof createAssistantData>>;
