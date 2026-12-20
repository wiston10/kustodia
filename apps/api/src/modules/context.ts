import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ROLES } from '../plugins/auth';

/** Organización y usuario de la petición; todas las consultas se filtran por orgId. */
export interface Ctx {
  orgId: string;
  /** null cuando no hay una persona del equipo detrás, como en un kiosco. */
  userId: string | null;
  /** Administra: puede entregar sin visto bueno. */
  canApprove: boolean;
  /** Sede donde ocurre la operación, si no es la del usuario. */
  siteId?: string | null;
}
export const ctxOf = (req: FastifyRequest): Ctx => ({ orgId: req.user.orgId, userId: req.user.sub, canApprove: ROLES.manage.includes(req.user.role) });

export const idParam = z.object({ id: z.string().uuid('Identificador inválido') });

export const paging = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** Texto opcional: '' se guarda como null. */
export const optText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
