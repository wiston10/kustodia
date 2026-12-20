import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { normalizeCode, resolveBranding, shortName, type Kiosk, type KioskAsset, type KioskPerson } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';
import { ctxOf, idParam, type Ctx } from './context';
import { checkoutBody, returnBody, type LoanService } from './loans';
import { publicUrl } from './branding';
import type { LockerService } from './lockers';
import { createRequest } from './requests';
import { resolveSite } from './sites';

const PREFIX = 'kio_';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Kiosco: una tablet fija donde cada quien pide y devuelve sin personal. No tiene permisos de nada más. */
export async function kioskRoutes(app: FastifyInstance, { db, clock, loans, lockers, appUrl }: { db: Db; clock: Clock; loans: LoanService; lockers: LockerService; appUrl: string }) {
  async function auth(req: FastifyRequest) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const k = token.startsWith(PREFIX)
      ? (
          await db.pool.query(
            'SELECT k.*, o.name AS org_name FROM kiosks k JOIN organizations o ON o.id = k.org_id WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND o.is_active',
            [sha(token)]
          )
        ).rows[0]
      : null;
    if (!k) throw new AppError('UNAUTHORIZED', 'Este kiosco no está activado.');
    req.user = { sub: k.id, orgId: k.org_id, role: 'consulta', name: k.name, kind: 'kiosco', siteId: k.site_id, orgName: k.org_name };
    const now = clock.now();
    if (!k.last_seen_at || now.getTime() - k.last_seen_at.getTime() > 60_000) await db.pool.query('UPDATE kiosks SET last_seen_at = $2 WHERE id = $1', [k.id, now]);
  }
  const kiosk = { preHandler: auth };
  // Probar documentos al azar para ver quién está registrado sale lento
  const lookup = { preHandler: auth, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } };
  const big = { preHandler: auth, bodyLimit: 3 * 1024 * 1024 };
  const ctx = (req: FastifyRequest): Ctx => ({ orgId: req.user.orgId, userId: null, canApprove: false, siteId: req.user.siteId });

  app.get('/kiosk/me', kiosk, async (req) => ({ name: req.user.name, orgName: req.user.orgName, branding: resolveBranding((await db.pool.query('SELECT branding FROM organizations WHERE id = $1', [req.user.orgId])).rows[0].branding) }));

  const person = async (orgId: string, raw: string) => {
    const code = normalizeCode(raw);
    const b = (await db.pool.query('SELECT * FROM borrowers WHERE org_id = $1 AND is_active AND (code = $2 OR card_code = $2) ORDER BY (code = $2) DESC LIMIT 1', [orgId, code])).rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'No encontramos ese carnet. Pide ayuda al personal.');
    return b;
  };

  app.post('/kiosk/identify', lookup, async (req): Promise<KioskPerson> => {
    const { code } = z.object({ code: z.string().trim().min(1).max(64) }).parse(req.body);
    const b = await person(req.user.orgId, code);
    const now = clock.now();
    const [open, block] = await Promise.all([
      db.pool.query(
        `SELECT a.code, a.name, l.due_at FROM loans l JOIN assets a ON a.id = l.asset_id WHERE l.borrower_id = $1 AND l.returned_at IS NULL ORDER BY l.due_at`,
        [b.id]
      ),
      db.pool.query(`SELECT 1 FROM sanctions WHERE borrower_id = $1 AND kind = 'bloqueo' AND lifted_at IS NULL AND starts_at <= $2 AND (ends_at IS NULL OR ends_at > $2) LIMIT 1`, [b.id, now]),
    ]);
    return {
      code: b.code,
      shortName: shortName(b.full_name),
      blocked: Boolean(block.rowCount),
      loans: open.rows.map((l) => ({ assetCode: l.code, assetName: l.name, dueAt: l.due_at.toISOString(), isOverdue: l.due_at < now })),
    };
  });

  app.get('/kiosk/assets/:code', lookup, async (req): Promise<KioskAsset> => {
    const { code } = z.object({ code: z.string().min(1).max(64) }).parse(req.params);
    const a = (
      await db.pool.query(
        `SELECT a.code, a.name, a.status, c.* FROM assets a LEFT JOIN LATERAL (
            SELECT requires_photos, requires_signature, requires_person_photo, requires_approval FROM asset_categories WHERE id = a.category_id) c ON TRUE
          WHERE a.org_id = $1 AND a.code = $2 AND a.status <> 'baja'`,
        [req.user.orgId, normalizeCode(code)]
      )
    ).rows[0];
    if (!a) throw new AppError('NOT_FOUND', 'Ese código no es de un activo.');
    return {
      code: a.code, name: a.name, status: a.status, requiresPhotos: Boolean(a.requires_photos), requiresSignature: Boolean(a.requires_signature),
      requiresPersonPhoto: Boolean(a.requires_person_photo), requiresApproval: Boolean(a.requires_approval),
    };
  });

  /** Puerta del activo, si vive en un locker de esta sede. */
  const boxFor = async (req: FastifyRequest, code: string) => {
    const a = (await db.pool.query('SELECT id FROM assets WHERE org_id = $1 AND code = $2', [req.user.orgId, normalizeCode(code)])).rows[0];
    const box = a && (await lockers.doorOf(req.user.orgId, a.id));
    if (box && box.site_id !== req.user.siteId) throw new AppError('NOT_AVAILABLE', `Ese activo se entrega y se devuelve en el locker ${box.name}, en ${box.site_name}.`);
    return box;
  };

  /** Reintento cuando la puerta no abrió: solo en los 10 minutos siguientes a la operación de este mismo kiosco. */
  app.post('/kiosk/open', kiosk, async (req) => {
    const { loanId } = z.object({ loanId: z.string().uuid() }).parse(req.body);
    const l = (
      await db.pool.query(
        `SELECT l.asset_id, l.borrower_id, o.reason FROM loans l JOIN locker_openings o ON o.asset_id = l.asset_id AND o.borrower_id = l.borrower_id
          WHERE l.id = $1 AND l.org_id = $2 AND o.kiosk_id = $3 AND o.at > $4 AND o.reason = CASE WHEN l.returned_at IS NULL THEN 'prestamo' ELSE 'devolucion' END
            AND NOT EXISTS (SELECT 1 FROM loans n WHERE n.asset_id = l.asset_id AND n.checked_out_at > l.checked_out_at)
            AND (SELECT count(*) FROM locker_openings x WHERE x.asset_id = l.asset_id AND x.kiosk_id = $3 AND x.at > $4) < 6
            AND NOT (SELECT x.ok FROM locker_openings x WHERE x.asset_id = l.asset_id ORDER BY x.at DESC, (x.ok IS TRUE) DESC LIMIT 1) ORDER BY o.at DESC LIMIT 1`,
        [loanId, req.user.orgId, req.user.sub, new Date(clock.now().getTime() - 600_000)]
      )
    ).rows[0];
    if (!l) throw new AppError('CONFLICT', 'Ya no se puede abrir desde aquí. Pide ayuda al personal.');
    return lockers.open(await lockers.doorOf(req.user.orgId, l.asset_id), { reason: l.reason, assetId: l.asset_id, borrowerId: l.borrower_id, kioskId: req.user.sub });
  });

  app.post('/kiosk/checkout', big, async (req, reply) => {
    // Ni fecha, ni hora, ni estado: en autoservicio mandan las reglas de la categoría
    const input = checkoutBody.omit({ dueAt: true, occurredAt: true, condition: true }).parse(req.body);
    const box = await boxFor(req, input.assetCode);
    const l = await loans.checkout(ctx(req), input);
    // Primero el préstamo y después la puerta: nunca sale algo sin responsable. Si no abre, se reintenta con /kiosk/open.
    const door = box ? await lockers.open(box, { reason: 'prestamo', assetId: l.assetId, borrowerId: l.borrowerId, kioskId: req.user.sub }) : null;
    reply.code(201);
    return { id: l.id, assetName: l.assetName, dueAt: l.dueAt, door };
  });

  app.post('/kiosk/return', big, async (req) => {
    const input = returnBody.omit({ occurredAt: true, condition: true }).parse(req.body);
    const box = await boxFor(req, input.assetCode);
    const r = await loans.giveBack(ctx(req), input);
    const door = box ? await lockers.open(box, { reason: 'devolucion', assetId: r.loan.assetId, borrowerId: r.loan.borrowerId, kioskId: req.user.sub }) : null;
    return { door, id: r.loan.id, assetName: r.loan.assetName, late: Boolean(r.sanction), blockedUntil: r.sanction?.endsAt ?? null };
  });

  app.post('/kiosk/requests', kiosk, async (req, reply) => {
    const body = z.object({ assetCode: z.string().trim().min(1).max(64), borrowerCode: z.string().trim().min(1).max(64) }).parse(req.body);
    const b = await person(req.user.orgId, body.borrowerCode);
    const a = (
      await db.pool.query(`SELECT a.id, c.default_loan_hours FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id WHERE a.org_id = $1 AND a.code = $2 AND a.status <> 'baja'`, [req.user.orgId, normalizeCode(body.assetCode)])
    ).rows[0];
    if (!a) throw new AppError('NOT_FOUND', 'Activo no encontrado.');
    const now = clock.now();
    const r = await createRequest(db, clock, { orgId: req.user.orgId, kind: 'prestamo', source: 'kiosco', assetId: a.id, borrowerId: b.id, startsAt: now, endsAt: new Date(now.getTime() + (a.default_loan_hours ?? 24) * 3_600_000) });
    reply.code(201);
    return { id: r.id };
  });

  // --- Administración
  const manage = { preHandler: app.requireAuth(ROLES.manage) };
  const toKiosk = (k: any): Kiosk => ({ id: k.id, name: k.name, siteId: k.site_id, siteName: k.site_name, createdAt: k.created_at.toISOString(), lastSeenAt: k.last_seen_at?.toISOString() ?? null });
  const SELECT = 'SELECT k.*, s.name AS site_name FROM kiosks k JOIN sites s ON s.id = k.site_id';

  app.get('/kiosks', manage, async (req) => {
    const { rows } = await db.pool.query(`${SELECT} WHERE k.org_id = $1 AND k.revoked_at IS NULL ORDER BY k.created_at`, [req.user.orgId]);
    return { items: rows.map(toKiosk) };
  });
  app.post('/kiosks', manage, async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(2).max(80), siteId: z.string().uuid().optional() }).parse(req.body);
    const siteId = await resolveSite(db.pool, ctxOf(req), body.siteId);
    const token = PREFIX + randomBytes(32).toString('base64url');
    const { rows } = await db.pool.query('INSERT INTO kiosks (org_id, site_id, name, token_hash, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [
      req.user.orgId, siteId, body.name, sha(token), req.user.sub, clock.now(),
    ]);
    const domain = (await db.pool.query('SELECT custom_domain FROM organizations WHERE id = $1', [req.user.orgId])).rows[0].custom_domain;
    reply.code(201);
    return { kiosk: toKiosk((await db.pool.query(`${SELECT} WHERE k.id = $1`, [rows[0].id])).rows[0]), url: `${publicUrl(appUrl, domain)}/kiosco#${token}` };
  });
  app.delete('/kiosks/:id', manage, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const r = await db.pool.query('UPDATE kiosks SET revoked_at = $3 WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL', [id, req.user.orgId, clock.now()]);
    if (!r.rowCount) throw new AppError('NOT_FOUND', 'Kiosco no encontrado.');
    reply.code(204);
  });
}
