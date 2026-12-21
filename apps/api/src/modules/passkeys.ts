import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
} from '@simplewebauthn/server';
import type { Db } from '../db/db';
import { AppError } from '../lib/errors';
import { ChallengeStore } from '../lib/challenges';
import type { Clock } from '../lib/clock';
import type { TokenClaims } from '../plugins/auth';
import { toOrg, toUser } from './mappers';

/** Dominio (rpID) y URL exacta de la web: el navegador solo entrega la llave a ese dominio. */
export interface WebAuthnConfig {
  rpID: string;
  rpName: string;
  origins: string[];
}

const credentialJson = z.object({ id: z.string().max(1024), rawId: z.string().max(1024), type: z.literal('public-key') }).passthrough();
const registerVerifyBody = z.object({ response: credentialJson, deviceName: z.string().trim().min(1).max(60).optional() });
const loginVerifyBody = z.object({ challengeId: z.string().max(100), response: credentialJson });

/**
 * Inicio de sesión con Face ID, Touch ID, huella o Windows Hello (WebAuthn / passkeys).
 * La biometría la verifica el dispositivo; la API solo guarda la llave pública y comprueba la firma.
 */
export async function passkeyRoutes(app: FastifyInstance, opts: { db: Db; webauthn: WebAuthnConfig; clock: Clock }) {
  const { db, webauthn } = opts;
  const registrations = new ChallengeStore<string>(5 * 60_000, opts.clock);
  const logins = new ChallengeStore<string>(5 * 60_000, opts.clock);
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.get('/auth/passkeys', { preHandler: app.requireAuth() }, async (req) => {
    const { rows } = await db.pool.query(
      'SELECT id, device_name, created_at, last_used_at FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at',
      [req.user.sub]
    );
    return rows.map((r) => ({
      id: r.id,
      deviceName: r.device_name,
      createdAt: new Date(r.created_at).toISOString(),
      lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
    }));
  });

  app.post('/auth/passkeys/register/options', { preHandler: app.requireAuth() }, async (req) => {
    const user = (await db.pool.query('SELECT id, email, name FROM users WHERE id = $1', [req.user.sub])).rows[0];
    const existing = (await db.pool.query('SELECT id, transports FROM webauthn_credentials WHERE user_id = $1', [user.id])).rows;
    const options = await generateRegistrationOptions({
      rpName: webauthn.rpName,
      rpID: webauthn.rpID,
      userID: new TextEncoder().encode(user.id),
      userName: user.email,
      userDisplayName: user.name,
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports as AuthenticatorTransportFuture[] })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
    });
    registrations.put(options.challenge, user.id);
    return options;
  });

  app.post('/auth/passkeys/register/verify', { preHandler: app.requireAuth() }, async (req, reply) => {
    const body = registerVerifyBody.parse(req.body);
    const expectedChallenge = registrations.take(req.user.sub);
    if (!expectedChallenge) throw new AppError('BAD_REQUEST', 'La solicitud venció. Intenta activar Face ID / huella de nuevo.');
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response: body.response as never,
        expectedChallenge,
        expectedOrigin: webauthn.origins,
        expectedRPID: webauthn.rpID,
        requireUserVerification: true,
      });
      if (!v.verified || !v.registrationInfo) throw new Error('no verificado');
      info = v.registrationInfo;
    } catch {
      throw new AppError('BAD_REQUEST', 'No se pudo verificar la llave biométrica de este dispositivo.');
    }
    const c = info.credential;
    await db.pool.query(
      `INSERT IGNORE INTO webauthn_credentials (id, user_id, public_key, counter, transports, device_name)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [c.id, req.user.sub, Buffer.from(c.publicKey), c.counter, c.transports ?? [], body.deviceName ?? 'Dispositivo']
    );
    return reply.code(201).send({ id: c.id });
  });

  app.delete<{ Params: { id: string } }>('/auth/passkeys/:id', { preHandler: app.requireAuth() }, async (req, reply) => {
    await db.pool.query('DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2', [req.params.id, req.user.sub]);
    return reply.code(204).send();
  });

  // Login sin usuario ni clave: el dispositivo ofrece las llaves guardadas para este dominio (passkeys).
  app.post('/auth/passkeys/login/options', limit, async () => {
    const options = await generateAuthenticationOptions({ rpID: webauthn.rpID, userVerification: 'required' });
    return { challengeId: logins.put(options.challenge), options };
  });

  app.post('/auth/passkeys/login/verify', limit, async (req) => {
    const body = loginVerifyBody.parse(req.body);
    const expectedChallenge = logins.take(body.challengeId);
    if (!expectedChallenge) throw new AppError('BAD_REQUEST', 'La solicitud venció. Intenta de nuevo.');
    const cred = (await db.pool.query('SELECT * FROM webauthn_credentials WHERE id = $1', [body.response.id])).rows[0];
    if (!cred) throw new AppError('UNAUTHORIZED', 'Esta llave no está vinculada a ninguna cuenta. Ingresa con tu clave y actívala en Ajustes.');
    let newCounter: number;
    try {
      const v = await verifyAuthenticationResponse({
        response: body.response as never,
        expectedChallenge,
        expectedOrigin: webauthn.origins,
        expectedRPID: webauthn.rpID,
        requireUserVerification: true,
        credential: {
          id: cred.id,
          publicKey: new Uint8Array(cred.public_key),
          counter: Number(cred.counter),
          transports: cred.transports as AuthenticatorTransportFuture[],
        },
      });
      if (!v.verified) throw new Error('no verificado');
      newCounter = v.authenticationInfo.newCounter;
    } catch {
      throw new AppError('UNAUTHORIZED', 'No se pudo verificar tu identidad con Face ID / huella.');
    }
    await db.pool.query('UPDATE webauthn_credentials SET counter = $2, last_used_at = now(3) WHERE id = $1', [cred.id, newCounter]);
    const user = (await db.pool.query('SELECT * FROM users WHERE id = $1', [cred.user_id])).rows[0];
    const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [user.org_id])).rows[0];
    if (!user.is_active) throw new AppError('UNAUTHORIZED', 'Usuario inactivo.');
    if (!org.is_active) throw new AppError('FORBIDDEN', 'Tu organización está suspendida. Contacta al soporte de Kustodia.');
    const claims: TokenClaims = { sub: user.id, orgId: user.org_id, role: user.role, name: user.name, tv: user.token_version };
    return { token: app.jwt.sign(claims), user: toUser(user), org: toOrg(org) };
  });
}
