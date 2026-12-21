import { hasFeature } from './entitlements';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { resolvePortal, type PortalAsset, type PortalHome } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import type { Messenger } from '../lib/messenger';
import { ROLES } from '../plugins/auth';
import { idParam, optText } from './context';
import { PHOTO } from './loans';
import { LOAN_SELECT, toLoan } from './mappers';
import { publicUrl } from './branding';
import type { PrivacyService } from './privacy';
import { createRequest, REQUEST_SELECT, type Decisions } from './requests';

const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;
const LINK_DAYS = 7;
const SESSION = '30d';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const iso = (v: Date) => new Date(v).toISOString();

/** Portal del prestatario: cada quien ve solo lo suyo y pide, renueva o reporta daños. */
export async function portalRoutes(app: FastifyInstance, { db, clock, messenger, appUrl, decisions, privacy }: { privacy: PrivacyService; db: Db; clock: Clock; messenger: Messenger; appUrl: string; decisions: Decisions }) {
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const orgBySlug = async (slug: string) => {
    const o = (await db.pool.query('SELECT id, name, slug, portal FROM organizations WHERE slug = $1 AND is_active', [slug])).rows[0];
    // Sin autoservicio en el plan, el portal no existe para el público (los datos no se tocan)
    return o && resolvePortal(o.portal).enabled && (await hasFeature(db.pool, o.id, 'autoservicio', clock.now())) ? o : null;
  };
  const signIn = (b: { id: string; org_id: string; full_name: string }) => {
    // La hora va en el token para poder cerrar todas las sesiones de una persona
    const token = app.jwt.sign({ sub: b.id, orgId: b.org_id, role: 'consulta', name: b.full_name, kind: 'portal', since: clock.now().getTime() }, { expiresIn: SESSION });
    return { token };
  };

  async function auth(req: FastifyRequest) {
    try {
      await req.jwtVerify();
    } catch {
      throw new AppError('UNAUTHORIZED', 'Tu sesión terminó. Entra de nuevo.');
    }
    if (req.user.kind !== 'portal') throw new AppError('FORBIDDEN', 'Usa tu acceso al portal.');
    const b = (
      await db.pool.query(
        `SELECT b.full_name, b.portal_valid_from, o.portal FROM borrowers b JOIN organizations o ON o.id = b.org_id
          WHERE b.id = $1 AND b.org_id = $2 AND b.is_active AND o.is_active`,
        [req.user.sub, req.user.orgId]
      )
    ).rows[0];
    if (!b || !resolvePortal(b.portal).enabled || (b.portal_valid_from && (req.user.since ?? 0) < b.portal_valid_from.getTime())) {
      throw new AppError('UNAUTHORIZED', 'Tu acceso al portal ya no está activo.');
    }
  }
  const mine = { preHandler: auth };

  // --- Entrada
  app.get('/portal/org/:slug', async (req) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const o = await orgBySlug(slug);
    if (!o) throw new AppError('NOT_FOUND', 'Este portal no existe o está apagado.');
    return { name: o.name, codesByEmail: !messenger.simulated && Boolean(messenger.email) };
  });

  // La respuesta es siempre la misma: no revela quién está registrado.
  app.post('/portal/code', limit, async (req) => {
    const body = z.object({ slug: z.string().max(80), document: z.string().trim().min(1).max(64) }).parse(req.body);
    const reply = { ok: true, message: 'Si ese documento está registrado con un correo, te enviamos un código que dura 10 minutos.' };
    const o = await orgBySlug(body.slug);
    if (!o || !messenger.email || messenger.simulated) return reply;
    const b = (await db.pool.query('SELECT id, full_name, email FROM borrowers WHERE org_id = $1 AND code = $2 AND is_active AND email IS NOT NULL', [o.id, body.document])).rows[0];
    if (!b) return reply;
    const now = clock.now();
    const recent = await db.pool.query(`SELECT count(*) n FROM portal_access WHERE borrower_id = $1 AND kind = 'codigo' AND created_at > $2`, [b.id, new Date(now.getTime() - 3_600_000)]);
    if (recent.rows[0].n >= 5) return reply;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await db.pool.query(
      `INSERT INTO portal_access (org_id, borrower_id, kind, secret_hash, expires_at, created_at) VALUES ($1,$2,'codigo',$3,$4,$5)`,
      [o.id, b.id, sha(`${b.id}:${code}`), new Date(now.getTime() + CODE_MINUTES * 60_000), now]
    );
    const text = `Hola, ${b.full_name}.\nTu código para entrar al portal de ${o.name} es ${code}. Dura ${CODE_MINUTES} minutos.\nSi no lo pediste, ignora este mensaje.`;
    // Sin esperar el envío: si tardara más solo con los registrados, se notaría quién lo está
    messenger
      .email({ to: b.email, subject: `Tu código de ${o.name}`, text, html: `<p>Tu código para entrar al portal es</p><p style="font-size:28px;letter-spacing:4px"><b>${code}</b></p><p>Dura ${CODE_MINUTES} minutos. Si no lo pediste, ignora este mensaje.</p>` })
      .catch((err) => req.log.error({ err }, 'No se pudo enviar el código del portal'));
    return reply;
  });

  app.post('/portal/login', limit, async (req) => {
    const body = z.object({ slug: z.string().max(80), document: z.string().trim().min(1).max(64), code: z.string().trim().regex(/^\d{6}$/) }).parse(req.body);
    const bad = new AppError('UNAUTHORIZED', 'El código no es correcto o ya venció.');
    const o = await orgBySlug(body.slug);
    if (!o) throw bad;
    const b = (await db.pool.query('SELECT * FROM borrowers WHERE org_id = $1 AND code = $2 AND is_active', [o.id, body.document])).rows[0];
    if (!b) throw bad;
    // Contar el intento antes de comparar evita probar muchos códigos a la vez
    const a = (
      await db.pool.query(
        `UPDATE portal_access SET attempts = attempts + 1 WHERE id = (
            SELECT id FROM portal_access WHERE borrower_id = $1 AND kind = 'codigo' ORDER BY created_at DESC LIMIT 1)
            AND used_at IS NULL AND expires_at > $2 AND attempts < $3 RETURNING id, secret_hash`,
        [b.id, clock.now(), CODE_ATTEMPTS]
      )
    ).rows[0];
    if (!a || a.secret_hash !== sha(`${b.id}:${body.code}`)) throw bad;
    const used = await db.pool.query('UPDATE portal_access SET used_at = $2 WHERE id = $1 AND used_at IS NULL', [a.id, clock.now()]);
    if (!used.rowCount) throw bad;
    return signIn(b);
  });

  app.post('/portal/link', limit, async (req) => {
    const { token } = z.object({ token: z.string().min(20).max(100) }).parse(req.body);
    const now = clock.now();
    const rows = await db.tx(async (c) => {
      const found = (
        await c.query(
          `SELECT p.id AS access_id, b.id, b.org_id, b.full_name FROM portal_access p JOIN borrowers b ON b.id = p.borrower_id JOIN organizations o ON o.id = b.org_id
            WHERE p.kind = 'enlace' AND p.secret_hash = $1 AND p.used_at IS NULL AND p.expires_at > $2
              AND b.is_active AND o.is_active AND (JSON_VALUE(o.portal, '$.enabled') IN ('true', '1')) FOR UPDATE`,
          [sha(token), now]
        )
      ).rows;
      if (!found[0]) return [];
      const used = await c.query('UPDATE portal_access SET used_at = $2 WHERE id = $1 AND used_at IS NULL', [found[0].access_id, now]);
      return used.rowCount ? found : [];
    });
    if (!rows[0]) throw new AppError('UNAUTHORIZED', 'Este enlace ya se usó o venció. Pide uno nuevo.');
    return signIn(rows[0]);
  });

  // --- Lo propio
  app.get('/portal/me', mine, async (req): Promise<PortalHome & { orgName: string }> => {
    const id = req.user.sub;
    const now = clock.now();
    const [person, loans, reservations, requests] = await Promise.all([
      db.pool.query(
        `SELECT b.*, o.name AS org_name, (SELECT max(coalesce(s.ends_at, '9999-12-31 23:59:59')) FROM sanctions s WHERE s.borrower_id = b.id AND s.kind = 'bloqueo'
            AND s.lifted_at IS NULL AND s.starts_at <= $2 AND (s.ends_at IS NULL OR s.ends_at > $2)) AS blocked_until
           FROM borrowers b JOIN organizations o ON o.id = b.org_id WHERE b.id = $1`,
        [id, now]
      ),
      db.pool.query(`${LOAN_SELECT} WHERE l.borrower_id = $1 AND l.returned_at IS NULL ORDER BY l.due_at`, [id]),
      db.pool.query(
        `SELECT r.id, a.name AS "assetName", r.starts_at, r.ends_at FROM reservations r JOIN assets a ON a.id = r.asset_id
          WHERE r.borrower_id = $1 AND r.status = 'activa' AND r.ends_at > $2 ORDER BY r.starts_at`,
        [id, now]
      ),
      db.pool.query(`${REQUEST_SELECT} WHERE r.borrower_id = $1 ORDER BY r.created_at DESC LIMIT 20`, [id]),
    ]);
    const b = person.rows[0];
    const policy = await privacy.settings(req.user.orgId);
    return {
      privacy: { version: policy.version, consented: (await privacy.consents(id, policy.minVersion)).some((c) => c.valid), requests: await privacy.requestsOf(id) },
      orgName: b.org_name,
      person: { fullName: b.full_name, code: b.code, groupName: b.group_name, blockedUntil: b.blocked_until ? (new Date(b.blocked_until).getUTCFullYear() === 9999 ? '9999-12-31T23:59:59.000Z' : iso(b.blocked_until)) : null },
      loans: loans.rows.map((r) => toLoan(r, now)).map(({ id, assetName, assetCode, checkedOutAt, dueAt, isOverdue }) => ({ id, assetName, assetCode, checkedOutAt, dueAt, isOverdue })),
      reservations: reservations.rows.map((r) => ({ id: r.id, assetName: r.assetName, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at) })),
      requests: requests.rows.map((r) => ({
        id: r.id, kind: r.kind, status: r.status, assetName: r.asset_name, startsAt: r.starts_at && iso(r.starts_at), endsAt: r.ends_at && iso(r.ends_at),
        decisionNote: r.decision_note, createdAt: iso(r.created_at),
      })),
    };
  });

  // --- Datos personales
  app.post('/portal/consent', mine, async (req) => {
    const b = z.object({ version: z.number().int().min(1), guardianName: optText(120) }).parse(req.body);
    await privacy.accept({ orgId: req.user.orgId, borrowerId: req.user.sub, version: b.version, source: 'portal', guardianName: b.guardianName });
    return { ok: true };
  });
  app.post('/portal/privacy-requests', mine, async (req, reply) => {
    const b = z.object({ kind: z.enum(['consulta', 'correccion', 'supresion', 'revocacion']), detail: optText(1000) }).parse(req.body);
    if (b.kind === 'correccion' && !b.detail) throw new AppError('BAD_REQUEST', 'Cuéntanos qué dato hay que corregir.');
    reply.code(201);
    return privacy.ask({ orgId: req.user.orgId, borrowerId: req.user.sub, kind: b.kind, detail: b.detail });
  });
  app.get('/portal/my-data', { ...mine, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => privacy.exportData(req.user.orgId, req.user.sub));

  // Catálogo: nunca dice quién tiene cada cosa.
  app.get('/portal/assets', mine, async (req): Promise<{ items: PortalAsset[] }> => {
    const { search } = z.object({ search: z.string().trim().max(100).default('') }).parse(req.query);
    const { rows } = await db.pool.query(
      `SELECT a.id, a.code, a.name, a.status, c.name AS "categoryName", s.name AS "siteName", coalesce(c.requires_approval, false) AS "requiresApproval"
         FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id LEFT JOIN sites s ON s.id = a.site_id
        WHERE a.org_id = $1 AND a.status <> 'baja' AND ($2 = '' OR a.name LIKE '%' || $2 || '%' OR a.code LIKE '%' || $2 || '%' OR c.name LIKE '%' || $2 || '%')
        ORDER BY (a.status = 'disponible') DESC, a.name LIMIT 60`,
      [req.user.orgId, search]
    );
    return { items: rows.map((r) => ({ ...r, requiresApproval: Boolean(r.requiresApproval) })) };
  });

  const when = z.string().datetime({ offset: true });
  app.post('/portal/requests', mine, async (req, reply) => {
    const body = z.object({ assetId: z.string().uuid(), startsAt: when, endsAt: when, note: optText(500) }).parse(req.body);
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt || endsAt <= clock.now()) throw new AppError('BAD_REQUEST', 'Revisa las fechas: la devolución debe ser después de la entrega.');
    if (endsAt.getTime() - startsAt.getTime() > 366 * 86_400_000) throw new AppError('BAD_REQUEST', 'El préstamo no puede durar más de un año.');
    const a = (
      await db.pool.query(
        `SELECT a.id, coalesce(c.requires_approval, false) AS requires_approval FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id
          WHERE a.id = $1 AND a.org_id = $2 AND a.status <> 'baja'`,
        [body.assetId, req.user.orgId]
      )
    ).rows[0];
    if (!a) throw new AppError('NOT_FOUND', 'Ese activo no está disponible para pedir.');
    const r = await createRequest(db, clock, { orgId: req.user.orgId, kind: 'prestamo', source: 'portal', assetId: a.id, borrowerId: req.user.sub, startsAt, endsAt, note: body.note });
    reply.code(201);
    return decisions.auto(r, !a.requires_approval);
  });

  app.post('/portal/requests/:id/cancel', mine, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rowCount } = await db.pool.query(`UPDATE requests SET status = 'cancelada', decided_at = $3 WHERE id = $1 AND borrower_id = $2 AND status = 'pendiente'`, [id, req.user.sub, clock.now()]);
    if (!rowCount) throw new AppError('NOT_FOUND', 'Esa solicitud ya fue respondida.');
    return { ok: true };
  });

  const ownLoan = async (req: FastifyRequest) => {
    const { id } = idParam.parse(req.params);
    const l = (
      await db.pool.query(
        `SELECT l.*, coalesce(c.requires_approval, false) AS requires_approval FROM loans l JOIN assets a ON a.id = l.asset_id LEFT JOIN asset_categories c ON c.id = a.category_id
          WHERE l.id = $1 AND l.borrower_id = $2 AND l.returned_at IS NULL`,
        [id, req.user.sub]
      )
    ).rows[0];
    if (!l) throw new AppError('NOT_FOUND', 'Préstamo no encontrado.');
    return l;
  };

  app.post('/portal/loans/:id/renew', mine, async (req, reply) => {
    const l = await ownLoan(req);
    const body = z.object({ endsAt: when, note: optText(500) }).parse(req.body);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= new Date(l.due_at) || endsAt <= clock.now()) throw new AppError('BAD_REQUEST', 'La nueva fecha debe ser posterior a la actual.');
    const r = await createRequest(db, clock, { orgId: req.user.orgId, kind: 'renovacion', source: 'portal', assetId: l.asset_id, borrowerId: req.user.sub, loanId: l.id, endsAt, note: body.note });
    reply.code(201);
    // Lo vencido siempre lo mira una persona: renovar no puede servir para saltarse el bloqueo
    return decisions.auto(r, !l.requires_approval && new Date(l.due_at) > clock.now());
  });

  app.post('/portal/loans/:id/damage', { ...mine, bodyLimit: 3 * 1024 * 1024 }, async (req, reply) => {
    const l = await ownLoan(req);
    const body = z.object({ note: z.string().trim().min(3).max(1000), photos: z.array(PHOTO).max(4).default([]) }).parse(req.body);
    reply.code(201);
    return createRequest(db, clock, { orgId: req.user.orgId, kind: 'dano', source: 'portal', assetId: l.asset_id, borrowerId: req.user.sub, loanId: l.id, note: body.note, photos: body.photos });
  });

  // --- Lado del equipo
  app.get('/portal/settings', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const o = (await db.pool.query('SELECT slug, portal, custom_domain FROM organizations WHERE id = $1', [req.user.orgId])).rows[0];
    return { ...resolvePortal(o.portal), url: `${publicUrl(appUrl, o.custom_domain)}/portal/${o.slug}`, codesByEmail: !messenger.simulated && Boolean(messenger.email) };
  });
  app.patch('/portal/settings', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const patch = z.object({ enabled: z.boolean(), autoApprove: z.boolean() }).partial().parse(req.body);
    const o = (await db.pool.query('UPDATE organizations SET portal = JSON_MERGE_PATCH(portal, $2) WHERE id = $1 RETURNING portal', [req.user.orgId, patch])).rows[0];
    return resolvePortal(o.portal);
  });

  app.post('/borrowers/:id/portal-link', { preHandler: app.requireAuth(ROLES.operate) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = (await db.pool.query('SELECT b.id, o.slug, o.portal, o.custom_domain FROM borrowers b JOIN organizations o ON o.id = b.org_id WHERE b.id = $1 AND b.org_id = $2 AND b.is_active', [id, req.user.orgId])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    if (!resolvePortal(b.portal).enabled) throw new AppError('CONFLICT', 'El portal está apagado. Un administrador lo enciende en Ajustes.');
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(clock.now().getTime() + LINK_DAYS * 86_400_000);
    await db.pool.query(
      `INSERT INTO portal_access (org_id, borrower_id, kind, secret_hash, expires_at, created_by, created_at) VALUES ($1,$2,'enlace',$3,$4,$5,$6)`,
      [req.user.orgId, id, sha(token), expiresAt, req.user.sub, clock.now()]
    );
    reply.code(201);
    // El token va después de #: el navegador no lo envía al servidor ni queda en sus registros
    return { url: `${publicUrl(appUrl, b.custom_domain)}/portal/${b.slug}#${token}`, expiresAt: expiresAt.toISOString() };
  });

  app.post('/borrowers/:id/portal-logout', { preHandler: app.requireAuth(ROLES.operate) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('UPDATE borrowers SET portal_valid_from = $3 WHERE id = $1 AND org_id = $2', [id, req.user.orgId, clock.now()]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Persona no encontrada.');
    await db.pool.query('UPDATE portal_access SET used_at = $2 WHERE borrower_id = $1 AND used_at IS NULL', [id, clock.now()]);
    return { ok: true };
  });
}
