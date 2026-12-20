import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { colorProblem, resolveBranding, type Branding } from '@kustodia/shared';
import type { Db } from '../db/db';
import { AppError } from '../lib/errors';
import { ROLES } from '../plugins/auth';

/** PNG, JPG o WebP según sus primeros bytes. Sin SVG: puede llevar código. */
const isImage = (url: string) => {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(url);
  if (!m) return false;
  const b = Buffer.from(m[2].slice(0, 24), 'base64');
  if (m[1] === 'png') return b.readUInt32BE(0) === 0x89504e47;
  if (m[1] === 'jpeg') return b[0] === 0xff && b[1] === 0xd8;
  return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
};
const body = z
  .object({
    name: z.string().trim().min(2).max(40).nullable(),
    color: z.string().nullable().superRefine((v, c) => {
      const problem = v && colorProblem(v);
      if (problem) c.addIssue({ code: 'custom', message: problem });
    }),
    logo: z.string().max(200_000, 'El logo pesa demasiado.').nullable().refine((v) => !v || isImage(v), 'El logo debe ser PNG, JPG o WebP.'),
  })
  .partial();

/** Dirección pública de la organización: su dominio propio o el de Kustodia. */
export const publicUrl = (appUrl: string, domain: string | null | undefined) => (domain ? `https://${domain}` : appUrl);

export async function brandingRoutes(app: FastifyInstance, { db }: { db: Db }) {
  // Público: la pantalla de entrada se pinta antes de saber quién entra. Con dominio propio lo dice la dirección.
  app.get('/branding', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req): Promise<Branding & { orgName: string | null }> => {
    const { slug } = z.object({ slug: z.string().max(80).optional() }).parse(req.query);
    const o = (
      await db.pool.query(`SELECT name, branding FROM organizations WHERE is_active AND ${slug ? 'slug' : 'custom_domain'} = $1`, [slug ?? req.hostname.toLowerCase()])
    ).rows[0];
    return { ...resolveBranding(o?.branding), orgName: o?.name ?? null };
  });
  app.patch('/branding', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => {
    const patch = body.parse(req.body);
    if (!Object.keys(patch).length) throw new AppError('BAD_REQUEST', 'No hay nada que cambiar.');
    const { rows } = await db.pool.query('UPDATE organizations SET branding = JSON_MERGE_PATCH(branding, $2) WHERE id = $1 RETURNING branding', [req.user.orgId, patch]);
    return resolveBranding(rows[0].branding);
  });
}
