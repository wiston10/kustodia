import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { incidentCode, INCIDENT_SEVERITY_LABEL, stepLabel, WARRANTY_NOTICE_DAYS, type ApprovalStep, type Feature, type IncidentSeverity, type OperationsBoard, type OperationsItem, type OperationsQueue, type UserRole } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { buildApproval, requestSteps } from './approvals';
import { getOrganizationEntitlements } from './entitlements';

const DAY_MS = 86_400_000;
const LIMIT = 25;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const day = (d: Date) => d.toISOString().slice(0, 10);

const PRIVACY_KIND: Record<string, string> = { consulta: 'Consulta', correccion: 'Corrección', supresion: 'Supresión', revocacion: 'Revocación' };
const REQUEST_KIND: Record<string, string> = { prestamo: 'Préstamo', renovacion: 'Renovación', dano: 'Reporte de daño' };

interface Source {
  kind: OperationsQueue['kind'];
  /** Quién la ve y qué sección del plan necesita. */
  roles: 'read' | 'operate' | 'manage';
  feature?: Feature;
  /** SQL con $1 = org, $2 = sede (o NULL), y los parámetros extra desde $3. Devuelve `total` en cada fila. */
  sql: string;
  params: (now: Date) => unknown[];
  item: (r: any, now: Date, user: { id: string; role: UserRole }) => OperationsItem;
  severity: (items: OperationsItem[], rows: any[], now: Date) => OperationsQueue['severity'];
}

/** A quién espera un nivel: los roles en minúscula, los nombres tal cual. */
const waitingFor = (s: ApprovalStep) => ('userId' in s ? stepLabel(s) : stepLabel(s).toLowerCase());

const ageDays = (at: string | null, now: Date) => (at ? (now.getTime() - new Date(at).getTime()) / DAY_MS : 0);
// Total en la misma consulta (ventana), para no repetir los filtros
const TOTAL = 'COUNT(*) OVER () AS total';
const ASSET_SITE = '($2 IS NULL OR a.site_id = $2)';

const SOURCES: Source[] = [
  {
    kind: 'prestamos_vencidos',
    roles: 'read',
    sql: `SELECT l.id, l.due_at, a.id asset_id, a.code asset_code, a.name asset_name, b.id borrower_id, b.code borrower_code, b.full_name, ${TOTAL}
            FROM loans l JOIN assets a ON a.id = l.asset_id JOIN borrowers b ON b.id = l.borrower_id
           WHERE l.org_id = $1 AND l.returned_at IS NULL AND l.due_at < $3 AND ${ASSET_SITE}
           ORDER BY l.due_at LIMIT ${LIMIT}`,
    params: (now) => [now],
    item: (r) => loanItem(r, true),
    severity: () => 'alta',
  },
  {
    kind: 'vencen_hoy',
    roles: 'read',
    sql: `SELECT l.id, l.due_at, a.id asset_id, a.code asset_code, a.name asset_name, b.id borrower_id, b.code borrower_code, b.full_name, ${TOTAL}
            FROM loans l JOIN assets a ON a.id = l.asset_id JOIN borrowers b ON b.id = l.borrower_id
           WHERE l.org_id = $1 AND l.returned_at IS NULL AND l.due_at >= $3 AND l.due_at < $4 AND ${ASSET_SITE}
           ORDER BY l.due_at LIMIT ${LIMIT}`,
    params: (now) => [now, new Date(now.getTime() + DAY_MS)],
    item: (r) => loanItem(r, false),
    severity: () => 'media',
  },
  {
    kind: 'solicitudes_pendientes',
    roles: 'operate',
    feature: 'solicitudes',
    sql: `SELECT q.id, q.kind, q.source, q.created_at, q.status, q.approval_steps, q.approval_level, q.level_since, q.escalate_after_hours, q.escalated_at,
                 a.id asset_id, a.code asset_code, a.name asset_name, b.id borrower_id, b.code borrower_code, b.full_name, ${TOTAL}
            FROM requests q JOIN assets a ON a.id = q.asset_id JOIN borrowers b ON b.id = q.borrower_id
           WHERE q.org_id = $1 AND q.status = 'pendiente' AND ${ASSET_SITE}
           ORDER BY q.created_at LIMIT ${LIMIT}`,
    params: () => [],
    item: (r, now, user) => {
      // Con niveles: en cuál va, a quién espera y si quien mira puede responderlo
      const a = buildApproval(r, [], user, now);
      const steps = requestSteps(r);
      return {
      id: r.id,
      title: `${REQUEST_KIND[r.kind] ?? r.kind}: ${r.asset_name}`,
      subtitle: a && steps
        ? `${r.full_name} · nivel ${a.level} de ${a.levels}, espera a ${waitingFor(steps[a.level - 1])}${a.escalated ? ' · escalada' : ''}`
        : `${r.full_name} · por ${r.source}`,
      at: iso(r.created_at),
      late: Boolean(a?.escalated),
      canDecide: a ? a.canDecide : allowed(user.role, 'manage'),
      assetId: r.asset_id,
      assetCode: r.asset_code,
      borrowerId: r.borrower_id,
      borrowerCode: r.borrower_code,
      };
    },
    // Una escalada es urgente
    severity: (items) => (items.some((i) => i.late) ? 'alta' : 'media'),
  },
  {
    kind: 'reservas_proximas',
    roles: 'operate',
    feature: 'reservas',
    sql: `SELECT r.id, r.starts_at, r.ends_at, a.id asset_id, a.code asset_code, a.name asset_name, b.id borrower_id, b.code borrower_code, b.full_name, ${TOTAL}
            FROM reservations r JOIN assets a ON a.id = r.asset_id JOIN borrowers b ON b.id = r.borrower_id
           WHERE r.org_id = $1 AND r.status = 'activa' AND r.starts_at >= $3 AND r.starts_at < $4 AND ${ASSET_SITE}
           ORDER BY r.starts_at LIMIT ${LIMIT}`,
    params: (now) => [now, new Date(now.getTime() + DAY_MS)],
    item: (r) => ({
      id: r.id,
      title: r.asset_name,
      subtitle: `Reservado para ${r.full_name}`,
      at: iso(r.starts_at),
      late: false,
      assetId: r.asset_id,
      assetCode: r.asset_code,
      borrowerId: r.borrower_id,
      borrowerCode: r.borrower_code,
    }),
    severity: () => 'baja',
  },
  {
    kind: 'traslados_en_transito',
    roles: 'read',
    feature: 'multisede',
    sql: `SELECT t.id, t.created_at, f.name from_name, d.name to_name,
                 (SELECT count(*) FROM transfer_items i WHERE i.transfer_id = t.id AND i.received_at IS NULL) pending, ${TOTAL}
            FROM transfers t JOIN sites f ON f.id = t.from_site_id JOIN sites d ON d.id = t.to_site_id
           WHERE t.org_id = $1 AND t.status = 'en_transito' AND ($2 IS NULL OR t.from_site_id = $2 OR t.to_site_id = $2)
           ORDER BY t.created_at LIMIT ${LIMIT}`,
    params: () => [],
    item: (r, now) => ({
      id: r.id,
      title: `${r.from_name} → ${r.to_name}`,
      subtitle: `${Number(r.pending)} activo(s) por recibir`,
      at: iso(r.created_at),
      late: ageDays(iso(r.created_at), now) > 3,
    }),
    severity: (items) => (items.some((i) => i.late) ? 'media' : 'baja'),
  },
  {
    kind: 'mantenimiento_abierto',
    roles: 'read',
    feature: 'mantenimiento',
    sql: `SELECT m.id, m.opened_at, m.reason, m.provider, a.id asset_id, a.code asset_code, a.name asset_name, ${TOTAL}
            FROM maintenance m JOIN assets a ON a.id = m.asset_id
           WHERE m.org_id = $1 AND m.closed_at IS NULL AND ${ASSET_SITE}
           ORDER BY m.opened_at LIMIT ${LIMIT}`,
    params: () => [],
    item: (r, now) => ({
      id: r.id,
      title: r.asset_name,
      subtitle: [r.reason, r.provider].filter(Boolean).join(' · '),
      at: iso(r.opened_at),
      late: ageDays(iso(r.opened_at), now) > 7,
      assetId: r.asset_id,
      assetCode: r.asset_code,
    }),
    severity: (items) => (items.some((i) => i.late) ? 'media' : 'baja'),
  },
  {
    kind: 'incidencias_abiertas',
    roles: 'operate',
    feature: 'incidencias',
    sql: `SELECT i.id, i.number, i.title, i.severity, i.due_at, a.id asset_id, a.code asset_code, u.name assigned_name, ${TOTAL}
            FROM incidents i JOIN assets a ON a.id = i.asset_id LEFT JOIN users u ON u.id = i.assigned_to
           WHERE i.org_id = $1 AND i.status IN ('abierta','en_curso') AND ${ASSET_SITE}
           ORDER BY i.due_at < $3 DESC, FIELD(i.severity, 'alta', 'media', 'baja'), i.due_at LIMIT ${LIMIT}`,
    params: (now) => [now],
    item: (r, now) => ({
      id: r.id,
      title: `${incidentCode(Number(r.number))} · ${r.title}`,
      subtitle: `Gravedad ${INCIDENT_SEVERITY_LABEL[r.severity as IncidentSeverity].toLowerCase()} · ${r.assigned_name ? `a cargo de ${r.assigned_name}` : 'sin responsable'}`,
      at: iso(r.due_at),
      late: new Date(r.due_at).getTime() < now.getTime(),
      assetId: r.asset_id,
      assetCode: r.asset_code,
      incidentId: r.id,
    }),
    // Una vencida o de gravedad alta es urgente
    severity: (items, rows) => (items.some((i) => i.late) || rows.some((r) => r.severity === 'alta') ? 'alta' : rows.some((r) => r.severity === 'media') ? 'media' : 'baja'),
  },
  {
    kind: 'garantias_por_vencer',
    roles: 'manage',
    sql: `SELECT a.id, a.warranty_until, a.code asset_code, a.name asset_name, ${TOTAL}
            FROM assets a
           WHERE a.org_id = $1 AND a.status <> 'baja' AND a.warranty_until >= $3 AND a.warranty_until <= $4 AND ${ASSET_SITE}
           ORDER BY a.warranty_until LIMIT ${LIMIT}`,
    params: (now) => [day(now), day(new Date(now.getTime() + WARRANTY_NOTICE_DAYS * DAY_MS))],
    item: (r) => ({
      id: r.id,
      title: r.asset_name,
      subtitle: `Código ${r.asset_code}`,
      at: `${String(r.warranty_until).slice(0, 10)}T00:00:00.000Z`,
      late: false,
      assetId: r.id,
      assetCode: r.asset_code,
    }),
    severity: () => 'baja',
  },
  {
    kind: 'habeas_data',
    roles: 'manage',
    feature: 'habeas_data',
    // Las solicitudes de titulares son de la organización, no de una sede
    sql: `SELECT p.id, p.kind, p.due_on, b.id borrower_id, b.code borrower_code, b.full_name, ${TOTAL}
            FROM privacy_requests p JOIN borrowers b ON b.id = p.borrower_id
           WHERE p.org_id = $1 AND p.closed_at IS NULL
           ORDER BY p.due_on LIMIT ${LIMIT}`,
    params: () => [],
    item: (r, now) => {
      const due = `${String(r.due_on).slice(0, 10)}T00:00:00.000Z`;
      return {
        id: r.id,
        title: `${PRIVACY_KIND[r.kind] ?? r.kind} de ${r.full_name}`,
        subtitle: 'La ley da 15 días hábiles para responder',
        at: due,
        late: String(r.due_on).slice(0, 10) < day(now),
        borrowerId: r.borrower_id,
        borrowerCode: r.borrower_code,
      };
    },
    severity: (items) => (items.some((i) => i.late) ? 'alta' : 'media'),
  },
];

function loanItem(r: any, late: boolean): OperationsItem {
  return {
    id: r.id,
    title: r.asset_name,
    subtitle: `${r.full_name} (${r.borrower_code})`,
    at: iso(r.due_at),
    late,
    assetId: r.asset_id,
    assetCode: r.asset_code,
    borrowerId: r.borrower_id,
    borrowerCode: r.borrower_code,
    loanId: r.id,
  };
}

const allowed = (role: UserRole, need: Source['roles']) =>
  need === 'read' || (need === 'operate' ? role !== 'consulta' : role === 'owner' || role === 'admin');

/**
 * Lo que alguien tiene que atender ahora, en colas, de lo más urgente a lo menos. Solo muestra colas que el rol
 * puede resolver y que el plan incluye. No tiene reglas propias: lee las mismas tablas que cada sección.
 */
export async function operationsBoard(db: Db, orgId: string, user: { id: string; role: UserRole }, now: Date, siteId: string | null): Promise<OperationsBoard> {
  const role = user.role;
  const { entitlements } = await getOrganizationEntitlements(db.pool, orgId, now);
  const sources = SOURCES.filter((s) => allowed(role, s.roles) && (!s.feature || entitlements.enabledFeatures.includes(s.feature)));
  const queues = await Promise.all(
    sources.map(async (s): Promise<OperationsQueue> => {
      const { rows } = await db.pool.query(s.sql, [orgId, siteId, ...s.params(now)]);
      const items = rows.map((r) => s.item(r, now, user));
      return { kind: s.kind, count: Number(rows[0]?.total ?? 0), severity: s.severity(items, rows, now), items };
    })
  );
  const order = { alta: 0, media: 1, baja: 2 };
  // Las colas vacías van al final (se muestran como «al día»), las demás por urgencia sin romper el orden de la tabla
  const ranked = queues.map((q, i) => ({ q, i })).sort((a, b) => Number(!a.q.count) - Number(!b.q.count) || order[a.q.severity] - order[b.q.severity] || a.i - b.i);
  return { generatedAt: now.toISOString(), queues: ranked.map((x) => x.q) };
}

export async function operationsRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  app.get('/operations', { preHandler: app.requireAuth(ROLES.read) }, async (req) => {
    const { siteId } = z.object({ siteId: z.string().uuid().optional() }).parse(req.query);
    return operationsBoard(db, req.user.orgId, { id: req.user.sub, role: req.user.role }, clock.now(), siteId ?? null);
  });
}
