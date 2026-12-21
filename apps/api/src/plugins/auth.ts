import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@kustodia/shared';
import { AppError } from '../lib/errors';
import type { Db } from '../db/db';
import { KEY_PREFIX, type KeyAuth } from '../modules/apiKeys';

export interface TokenClaims {
  sub: string;
  orgId: string;
  role: UserRole;
  name: string;
  /** Sin valor: alguien del equipo. Con valor: super admin, llave de API, prestatario en el portal (`sub` es la persona) o kiosco. */
  kind?: 'platform' | 'api' | 'portal' | 'kiosco';
  /** Solo en peticiones con llave de API; `sub` es entonces la persona que la creó. */
  apiKeyId?: string;
  /** Solo en sesiones del portal: cuándo empezó, en milisegundos. */
  since?: number;
  /** Solo en kioscos. */
  siteId?: string;
  orgName?: string;
  /** Versión de sesiones del usuario o super admin al firmar; si después sube, el token deja de valer. Sin valor = 0. */
  tv?: number;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenClaims;
    user: TokenClaims;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler: exige sesión válida de un usuario activo y, si se indican, uno de los roles. */
    requireAuth(roles?: UserRole[]): (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** preHandler: exige sesión de un super admin activo de la plataforma. */
    requirePlatform(): (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

/** Atajos de roles. */
export const ROLES = {
  manage: ['owner', 'admin'] as UserRole[],
  operate: ['owner', 'admin', 'operador'] as UserRole[],
  read: ['owner', 'admin', 'operador', 'consulta'] as UserRole[],
};

export default fp<{ secret: string; expiresIn: string; db: Db; keyAuth: KeyAuth }>(async (app, opts) => {
  await app.register(fastifyJwt, { secret: opts.secret, sign: { expiresIn: opts.expiresIn } });

  app.decorate('requireAuth', (roles?: UserRole[]) => {
    return async (req: FastifyRequest, _reply: FastifyReply) => {
      const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (bearer?.startsWith(KEY_PREFIX)) {
        req.user = await opts.keyAuth(bearer, req.routeOptions.url);
        if (roles && !roles.includes(req.user.role)) throw new AppError('FORBIDDEN', 'El permiso de esta llave no alcanza para esta acción.');
        return;
      }
      try {
        await req.jwtVerify();
      } catch {
        throw new AppError('UNAUTHORIZED', 'Sesión inválida o vencida. Inicia sesión de nuevo.');
      }
      if (req.user.kind) throw new AppError('FORBIDDEN', 'Usa una cuenta de la organización.');
      // El rol y el estado se leen de la base: un usuario desactivado (o su organización suspendida) pierde acceso de inmediato.
      const { rows } = await opts.db.pool.query(
        `SELECT u.role, u.is_active AND o.is_active AS is_active, u.token_version
           FROM users u JOIN organizations o ON o.id = u.org_id
          WHERE u.id = $1 AND u.org_id = $2`,
        [req.user.sub, req.user.orgId]
      );
      if (!rows[0] || !rows[0].is_active) throw new AppError('UNAUTHORIZED', 'Usuario u organización inactivos.');
      if ((req.user.tv ?? 0) !== rows[0].token_version) throw new AppError('UNAUTHORIZED', 'Tu sesión se cerró. Inicia sesión de nuevo.');
      req.user.role = rows[0].role;
      if (roles && !roles.includes(req.user.role)) {
        throw new AppError('FORBIDDEN', 'No tienes permiso para esta acción.');
      }
    };
  });

  app.decorate('requirePlatform', () => {
    return async (req: FastifyRequest, _reply: FastifyReply) => {
      try {
        await req.jwtVerify();
      } catch {
        throw new AppError('UNAUTHORIZED', 'Sesión inválida o vencida. Inicia sesión de nuevo.');
      }
      if (req.user.kind !== 'platform') throw new AppError('FORBIDDEN', 'Solo para super administradores.');
      const { rows } = await opts.db.pool.query('SELECT is_active, token_version FROM platform_admins WHERE id = $1', [req.user.sub]);
      if (!rows[0]?.is_active) throw new AppError('UNAUTHORIZED', 'Super administrador inactivo.');
      if ((req.user.tv ?? 0) !== rows[0].token_version) throw new AppError('UNAUTHORIZED', 'Tu sesión se cerró. Inicia sesión de nuevo.');
    };
  });
});
