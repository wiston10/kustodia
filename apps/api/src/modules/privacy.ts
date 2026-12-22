import type { FastifyInstance } from 'fastify';
import type { Client } from '../db/db';
import { z } from 'zod';
import { addBusinessDays, policyTemplate, PRIVACY_DAYS, resolveLocation, resolvePrivacy, type Consent, type PrivacyCheck, type PrivacyRequest, type PrivacyRequestKind } from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { idParam, optText } from './context';
import { localDate } from './notifications';

const iso = (d: Date | null) => (d ? d.toISOString() : null);
/** Autorización vigente de la persona `b.id`; $V es la versión mínima. */
export const consentOk = (min: string) => `EXISTS (SELECT 1 FROM consents c WHERE c.borrower_id = b.id AND c.revoked_at IS NULL AND c.policy_version >= ${min})`;

export async function assertConsent(c: Queryable, orgPrivacy: unknown, borrower: { id: string; full_name: string }) {
  const p = resolvePrivacy(orgPrivacy as object);
  if (!p.requireConsent || !p.version) return;
  const ok = await c.query('SELECT 1 FROM consents WHERE borrower_id = $1 AND revoked_at IS NULL AND policy_version >= $2 LIMIT 1', [borrower.id, p.minVersion]);
  if (!ok.rowCount) throw new AppError('BORROWER_BLOCKED', `${borrower.full_name} no ha autorizado el uso de sus datos. Puede hacerlo en el portal, o regístralo en su ficha.`);
}

export function createPrivacy(db: Db, clock: Clock) {
  const toRequest = (r: any): PrivacyRequest => ({
    id: r.id, borrowerId: r.borrower_id, borrowerName: r.borrower_name, kind: r.kind, detail: r.detail, dueOn: r.due, overdue: !r.closed_at && r.due < clock.now().toISOString().slice(0, 10),
    response: r.response, createdAt: iso(r.created_at)!, closedAt: iso(r.closed_at),
  });
  const REQUESTS = `SELECT r.*, DATE_FORMAT(r.due_on, '%Y-%m-%d') AS due, b.full_name AS borrower_name FROM privacy_requests r JOIN borrowers b ON b.id = r.borrower_id`;

  async function settings(orgId: string) {
    return resolvePrivacy((await db.pool.query('SELECT privacy FROM organizations WHERE id = $1', [orgId])).rows[0].privacy);
  }
  async function consents(borrowerId: string, minVersion: number): Promise<Consent[]> {
    const { rows } = await db.pool.query('SELECT * FROM consents WHERE borrower_id = $1 ORDER BY at DESC', [borrowerId]);
    return rows.map((r) => ({ policyVersion: r.policy_version, source: r.source, guardianName: r.guardian_name, at: iso(r.at)!, revokedAt: iso(r.revoked_at), valid: !r.revoked_at && r.policy_version >= minVersion }));
  }
  /** Solo se acepta la versión que está publicada ahora: es la que la persona acaba de leer. */
  async function accept(o: { orgId: string; borrowerId: string; version: number; source: 'portal' | 'mostrador'; guardianName: string | null; userId?: string | null }) {
    const p = await settings(o.orgId);
    if (!p.version) throw new AppError('CONFLICT', 'Todavía no hay una política de datos publicada.');
    if (o.version !== p.version) throw new AppError('CONFLICT', 'La política cambió. Recarga la página y léela de nuevo.');
    if ((await consents(o.borrowerId, p.version)).some((c) => c.valid)) return;
    await db.pool.query('INSERT INTO consents (org_id, borrower_id, policy_version, source, guardian_name, recorded_by, at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      o.orgId, o.borrowerId, p.version, o.source, o.guardianName, o.userId ?? null, clock.now(),
    ]);
  }
  async function ask(o: { orgId: string; borrowerId: string; kind: PrivacyRequestKind; detail: string | null }) {
    const now = clock.now();
    const open = await db.pool.query('SELECT count(*) n FROM privacy_requests WHERE borrower_id = $1 AND closed_at IS NULL', [o.borrowerId]);
    if (open.rows[0].n >= 5) throw new AppError('CONFLICT', 'Ya tienes varias solicitudes abiertas. Espera la respuesta.');
    const tz = (await db.pool.query('SELECT timezone FROM organizations WHERE id = $1', [o.orgId])).rows[0].timezone;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
    const { rows } = await db.pool.query('INSERT INTO privacy_requests (org_id, borrower_id, kind, detail, due_on, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [
      o.orgId, o.borrowerId, o.kind, o.detail, addBusinessDays(today, PRIVACY_DAYS[o.kind]), now,
    ]);
    return toRequest((await db.pool.query(`${REQUESTS} WHERE r.id = $1`, [rows[0].id])).rows[0]);
  }
  const requestsOf = async (borrowerId: string) => (await db.pool.query(`${REQUESTS} WHERE r.borrower_id = $1 ORDER BY r.created_at DESC LIMIT 20`, [borrowerId])).rows.map(toRequest);

  /** Todo lo que hay guardado de una persona, para entregárselo. */
  async function exportData(orgId: string, id: string) {
    const b = (await db.pool.query('SELECT code, card_code, full_name, email, phone, group_name, notes, is_active, created_at FROM borrowers WHERE id = $1 AND org_id = $2', [id, orgId])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    const q = async (sql: string) => (await db.pool.query(sql, [id])).rows;
    const asset = 'a.code AS activo_codigo, a.name AS activo';
    return {
      generado: clock.now().toISOString(),
      persona: { codigo: b.code, carnet: b.card_code, nombre: b.full_name, correo: b.email, telefono: b.phone, grupo: b.group_name, observaciones: b.notes, activa: b.is_active, registrada: b.created_at },
      autorizaciones: await q('SELECT policy_version AS version, source AS medio, guardian_name AS representante, at AS fecha, revoked_at AS retirada FROM consents WHERE borrower_id = $1 ORDER BY at'),
      prestamos: await q(`SELECT ${asset}, l.checked_out_at AS entregado, l.due_at AS vence, l.returned_at AS devuelto, l.notes_out AS notas_entrega, l.notes_in AS notas_devolucion, l.damages AS danos, l.signature_out AS firma, l.person_photo AS foto FROM loans l JOIN assets a ON a.id = l.asset_id WHERE l.borrower_id = $1 ORDER BY l.checked_out_at`),
      reservas: await q(`SELECT ${asset}, r.starts_at AS desde, r.ends_at AS hasta, r.status AS estado FROM reservations r JOIN assets a ON a.id = r.asset_id WHERE r.borrower_id = $1 ORDER BY r.starts_at`),
      solicitudes: await q(`SELECT ${asset}, r.kind AS tipo, r.status AS estado, r.note AS nota, r.photos AS fotos, r.decision_note AS respuesta, r.created_at AS fecha FROM requests r JOIN assets a ON a.id = r.asset_id WHERE r.borrower_id = $1 ORDER BY r.created_at`),
      incidencias: await q(`SELECT ${asset}, concat('INC-', i.number) AS incidencia, i.kind AS tipo, i.title AS titulo, i.description AS descripcion, i.status AS estado, i.resolution AS resolucion, i.borrower_charge AS cobro, i.opened_at AS fecha FROM incidents i JOIN assets a ON a.id = i.asset_id WHERE i.borrower_id = $1 ORDER BY i.opened_at`),
      sanciones: await q('SELECT kind AS tipo, reason AS motivo, starts_at AS desde, ends_at AS hasta, lifted_at AS levantada FROM sanctions WHERE borrower_id = $1 ORDER BY starts_at'),
      avisos: await q('SELECT channel AS medio, recipient AS destino, subject AS asunto, created_at AS fecha, status AS estado FROM notifications WHERE borrower_id = $1 ORDER BY created_at'),
      ubicaciones: await q(`SELECT ${asset}, p.lat AS latitud, p.lng AS longitud, p.source AS origen, p.at AS fecha FROM positions p JOIN loans l ON l.id = p.loan_id JOIN assets a ON a.id = p.asset_id WHERE l.borrower_id = $1 ORDER BY p.at`),
      solicitudesDeDatos: await q('SELECT kind AS tipo, detail AS detalle, response AS respuesta, created_at AS fecha, closed_at AS cerrada FROM privacy_requests WHERE borrower_id = $1 ORDER BY created_at'),
    };
  }

  /** Quita lo que identifica a la persona y deja el historial de los activos. No se puede deshacer. */
  async function anonymize(c: Client, orgId: string, id: string) {
    const b = (await c.query('SELECT * FROM borrowers WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, orgId])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    if (b.anonymized_at) throw new AppError('CONFLICT', 'Esta persona ya fue anonimizada.');
    if ((await c.query('SELECT 1 FROM loans WHERE borrower_id = $1 AND returned_at IS NULL LIMIT 1', [id])).rowCount) throw new AppError('CONFLICT', 'Tiene activos sin devolver. Recíbelos antes de borrar sus datos.');
    const now = clock.now();
    await c.query(
      `UPDATE borrowers SET code = 'ANON-' || upper(left(replace(UUID(), '-', ''), 10)), full_name = 'Persona anonimizada', email = NULL, phone = NULL, group_name = NULL,
              notes = NULL, card_code = NULL, is_active = FALSE, portal_valid_from = $2, anonymized_at = $2 WHERE id = $1`,
      [id, now]
    );
    await c.query('DELETE FROM positions WHERE loan_id IN (SELECT id FROM loans WHERE borrower_id = $1)', [id]);
    await c.query(`UPDATE maintenance SET reason = 'Devuelto dañado' WHERE loan_id IN (SELECT id FROM loans WHERE borrower_id = $1)`, [id]);
    await c.query('UPDATE loans SET signature_out = NULL, person_photo = NULL, notes_out = NULL, notes_in = NULL WHERE borrower_id = $1', [id]);
    await c.query(`UPDATE requests SET note = NULL, decision_note = NULL, photos = '[]', status = CASE WHEN status IN ('pendiente','aprobada') THEN 'cancelada' ELSE status END WHERE borrower_id = $1`, [id]);
    await c.query(`UPDATE reservations SET status = CASE WHEN status = 'activa' THEN 'cancelada' ELSE status END WHERE borrower_id = $1`, [id]);
    await c.query(`UPDATE sanctions SET reason = 'Motivo retirado' WHERE borrower_id = $1`, [id]);
    // Las incidencias siguen en el historial del activo, sin lo que se escribió sobre la persona
    await c.query(`UPDATE incident_notes n JOIN incidents i ON i.id = n.incident_id SET n.body = 'Nota retirada' WHERE i.borrower_id = $1 AND n.kind = 'nota'`, [id]);
    await c.query(`UPDATE incidents SET title = 'Incidencia (datos de la persona retirados)', description = NULL, photos = '[]' WHERE borrower_id = $1`, [id]);
    await c.query('UPDATE consents SET guardian_name = NULL, revoked_at = coalesce(revoked_at, $2) WHERE borrower_id = $1', [id, now]);
    await c.query('UPDATE privacy_requests SET detail = NULL WHERE borrower_id = $1', [id]);
    await c.query('DELETE FROM portal_access WHERE borrower_id = $1', [id]);
    await c.query('DELETE FROM notifications WHERE borrower_id = $1', [id]);
    // Los eventos de la persona quedan, sin su detalle (motivos, notas, fechas que la identifiquen)
    await c.query(`UPDATE domain_events SET payload = '{}' WHERE org_id = $1 AND borrower_id = $2`, [orgId, id]);
    await c.query(`DELETE d FROM webhook_deliveries d JOIN webhook_endpoints w ON w.id = d.endpoint_id WHERE w.org_id = $1 AND JSON_VALUE(d.payload, '$.datos.persona.id') = $2`, [orgId, id]);
    // El registro de auditoría solo deja cambiar sus datos a esta conexión y mientras dure esto
    await c.query(`SET @kustodia_anonimizar = 'si'`);
    try {
      await c.query(
        `UPDATE audit_log SET data = '{}', ip = CASE WHEN actor_id = $2 THEN NULL ELSE ip END, actor_name = CASE WHEN actor_id = $2 THEN 'Persona anonimizada' ELSE actor_name END
          WHERE org_id = $1 AND (actor_id = $2 OR entity_id = $2 OR JSON_VALUE(data, '$.borrowerId') = $2 OR JSON_VALUE(data, '$.code') = ANY($3) OR JSON_VALUE(data, '$.borrowerCode') = ANY($3))`,
        [orgId, id, [b.code, b.card_code].filter(Boolean)]
      );
    } finally {
      await c.query('SET @kustodia_anonimizar = NULL');
    }
  }

  async function checks(orgId: string): Promise<PrivacyCheck[]> {
    const p = await settings(orgId);
    const r = (
      await db.pool.query(
        `SELECT CAST((SELECT count(*) FROM borrowers b WHERE b.org_id = o.id AND b.is_active) AS SIGNED) AS people,
                CAST((SELECT count(*) FROM borrowers b WHERE b.org_id = o.id AND b.is_active AND ${consentOk('$2')}) AS SIGNED) AS consented,
                CAST((SELECT count(*) FROM privacy_requests q WHERE q.org_id = o.id AND q.closed_at IS NULL AND q.due_on < $3) AS SIGNED) AS late FROM organizations o WHERE o.id = $1`,
        [orgId, p.minVersion, clock.now()]
      )
    ).rows[0];
    const contact = Boolean(p.contactName && p.contactEmail && p.contactAddress && p.contactPhone);
    return [
      { key: 'contacto', label: 'Responsable y datos de contacto', ok: contact, detail: contact ? p.contactEmail : 'Completa nombre, correo, dirección y teléfono.' },
      { key: 'politica', label: 'Política publicada', ok: p.version > 0, detail: p.version ? `Versión ${p.version}` : 'Genera el borrador, revísalo y publícalo.' },
      { key: 'autorizaciones', label: 'Autorización de todas las personas', ok: p.version > 0 && r.consented === r.people, detail: `${r.consented} de ${r.people} personas activas` },
      { key: 'plazos', label: 'Solicitudes respondidas a tiempo', ok: r.late === 0, detail: r.late ? `${r.late} con el plazo vencido` : 'Ninguna vencida' },
      { key: 'imagenes', label: 'Borrado automático de firmas y fotos de personas', ok: p.imageRetentionDays !== null, detail: p.imageRetentionDays ? `${p.imageRetentionDays} días después de la devolución` : 'Se guardan sin límite de tiempo.' },
    ];
  }

  /** Tarea diaria de retención. */
  async function purgeImages() {
    await db.pool.query(
      `UPDATE loans l JOIN organizations o ON o.id = l.org_id SET l.signature_out = NULL, l.person_photo = NULL
        WHERE (l.signature_out IS NOT NULL OR l.person_photo IS NOT NULL) AND (JSON_VALUE(o.privacy, '$.imageRetentionDays')) IS NOT NULL
          AND l.returned_at < $1 - INTERVAL (CAST((JSON_VALUE(o.privacy, '$.imageRetentionDays')) AS SIGNED)) DAY`,
      [clock.now()]
    );
  }
  return { settings, consents, accept, ask, requestsOf, exportData, anonymize, checks, purgeImages, REQUESTS, toRequest };
}
export type PrivacyService = ReturnType<typeof createPrivacy>;

export async function privacyRoutes(app: FastifyInstance, { db, clock, privacy }: { db: Db; clock: Clock; privacy: PrivacyService }) {
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const operate = { preHandler: app.requireAuth(ROLES.operate) };

  // Público: la política debe poder leerse sin cuenta
  app.get('/public/privacy/:slug', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const r = (await db.pool.query('SELECT o.name, p.version, p.text, p.published_at FROM organizations o JOIN privacy_policies p ON p.org_id = o.id AND p.version = (SELECT max(version) FROM privacy_policies WHERE org_id = o.id) WHERE o.slug = $1 AND o.is_active', [slug])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Esta organización no ha publicado su política de datos.');
    return { orgName: r.name, version: r.version, text: r.text, publishedAt: iso(r.published_at) };
  });

  app.get('/privacy', manage, async (req) => {
    const o = (await db.pool.query('SELECT name, slug, location, timezone, CAST((SELECT count(*) FROM trackers t WHERE t.org_id = o.id) AS SIGNED) AS trackers FROM organizations o WHERE id = $1', [req.user.orgId])).rows[0];
    const s = await privacy.settings(req.user.orgId);
    const current = (await db.pool.query('SELECT text FROM privacy_policies WHERE org_id = $1 ORDER BY version DESC LIMIT 1', [req.user.orgId])).rows[0];
    const draft = policyTemplate({ ...s, orgName: o.name, location: o.trackers > 0 || resolveLocation(o.location).captureOnLoan, date: localDate(clock.now(), o.timezone) });
    return { settings: s, checks: await privacy.checks(req.user.orgId), text: current?.text ?? null, draft, path: `/privacidad/${o.slug}` };
  });
  app.patch('/privacy', manage, async (req) => {
    const text = (max: number) => z.string().trim().max(max);
    const patch = z
      .object({ contactName: text(120), contactEmail: z.union([z.literal(''), z.string().trim().email().max(200)]), contactAddress: text(200), contactPhone: text(40), requireConsent: z.boolean(), imageRetentionDays: z.number().int().min(1).max(3650).nullable() })
      .partial()
      .parse(req.body);
    if (patch.requireConsent && !(await privacy.settings(req.user.orgId)).version) throw new AppError('CONFLICT', 'Publica primero la política de datos.');
    return resolvePrivacy((await db.pool.query('UPDATE organizations SET privacy = JSON_MERGE_PATCH(privacy, $2) WHERE id = $1 RETURNING privacy', [req.user.orgId, patch])).rows[0].privacy);
  });
  app.post('/privacy/policy', manage, async (req, reply) => {
    const { text, renew } = z.object({ text: z.string().trim().min(200).max(30_000), renew: z.boolean().default(false) }).parse(req.body);
    if (/\[(dirección|correo|teléfono|área o persona encargada)\]/.test(text)) throw new AppError('BAD_REQUEST', 'Faltan datos de contacto: completa lo que está entre corchetes.');
    const now = clock.now();
    const version = await db.tx(async (c) => {
      const p = resolvePrivacy((await c.query('SELECT privacy FROM organizations WHERE id = $1 FOR UPDATE', [req.user.orgId])).rows[0].privacy);
      const v = p.version + 1;
      await c.query('INSERT INTO privacy_policies (org_id, version, text, published_by, published_at) VALUES ($1,$2,$3,$4,$5)', [req.user.orgId, v, text, req.user.sub, now]);
      await c.query('UPDATE organizations SET privacy = JSON_MERGE_PATCH(privacy, $2) WHERE id = $1', [req.user.orgId, { version: v, publishedAt: now.toISOString(), minVersion: renew ? v : p.minVersion }]);
      return v;
    });
    reply.code(201);
    return { version };
  });

  app.get('/privacy/requests', manage, async (req) => {
    const { rows } = await db.pool.query(`${privacy.REQUESTS} WHERE r.org_id = $1 ORDER BY (r.closed_at IS NOT NULL), r.due_on LIMIT 200`, [req.user.orgId]);
    return { items: rows.map(privacy.toRequest) };
  });
  app.post('/privacy/requests/:id/close', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    const { response } = z.object({ response: z.string().trim().min(3).max(2000) }).parse(req.body);
    const r = (await db.pool.query('UPDATE privacy_requests SET response = $3, closed_at = $4, closed_by = $5 WHERE id = $1 AND org_id = $2 AND closed_at IS NULL RETURNING borrower_id, kind', [id, req.user.orgId, response, clock.now(), req.user.sub])).rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'Esa solicitud ya fue respondida.');
    return { ok: true };
  });

  // --- Por persona
  const own = async (id: string, orgId: string) => {
    if (!(await db.pool.query('SELECT 1 FROM borrowers WHERE id = $1 AND org_id = $2', [id, orgId])).rowCount) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
  };
  app.get('/borrowers/:id/consents', operate, async (req) => {
    const { id } = idParam.parse(req.params);
    await own(id, req.user.orgId);
    const s = await privacy.settings(req.user.orgId);
    return { version: s.version, items: await privacy.consents(id, s.minVersion) };
  });
  app.post('/borrowers/:id/consents', operate, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ version: z.number().int().min(1), guardianName: optText(120) }).parse(req.body);
    await own(id, req.user.orgId);
    await privacy.accept({ orgId: req.user.orgId, borrowerId: id, version: b.version, source: 'mostrador', guardianName: b.guardianName, userId: req.user.sub });
    reply.code(201);
    return { ok: true };
  });
  app.post('/borrowers/:id/consents/revoke', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    await own(id, req.user.orgId);
    await db.pool.query('UPDATE consents SET revoked_at = $2 WHERE borrower_id = $1 AND revoked_at IS NULL', [id, clock.now()]);
    return { ok: true };
  });
  app.get('/borrowers/:id/data-export', manage, async (req) => privacy.exportData(req.user.orgId, idParam.parse(req.params).id));
  app.post('/borrowers/:id/anonymize', manage, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.tx((c) => privacy.anonymize(c, req.user.orgId, id));
    return { ok: true };
  });
}
