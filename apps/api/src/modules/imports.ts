import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizeCode, parseCondition, parseMoney, suggestAssetCode, type ImportResult } from '@kustodia/shared';
import type { Db } from '../db/db';
import type { Clock } from '../lib/clock';
import { ROLES } from '../plugins/auth';
import { ctxOf, optText, type Ctx } from './context';
import { addEvent } from './events';
import { resolveSite } from './sites';
import { assertAssetCapacity } from './entitlements';

const MAX_ROWS = 5000;
/** Señal interna para deshacer la transacción en modo prueba sin tratarlo como error. */
class DryRun extends Error {
  constructor(readonly result: ImportResult) {
    super('dry-run');
  }
}

const assetRow = z.object({
  name: z.string().trim().min(1).max(150),
  code: optText(64),
  category: optText(80),
  brand: optText(80),
  model: optText(80),
  serial: optText(80),
  location: optText(120),
  site: optText(120),
  condition: optText(40),
  value: z.union([z.number(), z.string()]).nullish(),
  notes: optText(1000),
});

const FIELD: Record<string, string> = {
  name: 'nombre', code: 'código', category: 'categoría', brand: 'marca', model: 'modelo', serial: 'serial',
  location: 'ubicación', site: 'sede', fullName: 'nombre', groupName: 'grupo', email: 'correo', phone: 'teléfono', notes: 'notas',
};
export const rowError = (e: z.ZodError) => {
  const issue = e.issues[0];
  const field = FIELD[String(issue.path[0])] ?? String(issue.path[0] ?? 'fila');
  return issue.code === 'too_big' ? `${field}: texto demasiado largo.` : `${field}: dato inválido.`;
};

/** Ejecuta la importación; en modo prueba devuelve el mismo resultado sin guardar nada. */
export async function runImport(db: Db, dryRun: boolean, fn: Parameters<Db['tx']>[0]): Promise<ImportResult> {
  try {
    return await db.tx(async (c) => {
      const result = (await fn(c)) as ImportResult;
      if (dryRun) throw new DryRun(result);
      return result;
    });
  } catch (e) {
    if (e instanceof DryRun) return e.result;
    throw e;
  }
}

export async function importRoutes(app: FastifyInstance, { db, clock }: { db: Db; clock: Clock }) {
  async function importAssets(ctx: Ctx, input: unknown[], dryRun: boolean): Promise<ImportResult> {
    return runImport(db, dryRun, async (c) => {
      const errors: NonNullable<ImportResult['errors']> = [];
      const existing = new Map<string, { id: string; status: string }>(
        (await c.query('SELECT id, code, status FROM assets WHERE org_id = $1', [ctx.orgId])).rows.map((r) => [r.code, r])
      );
      const categories = new Map<string, { id: string; name: string }>(
        (await c.query('SELECT id, name FROM asset_categories WHERE org_id = $1', [ctx.orgId])).rows.map((r) => [r.name.toLowerCase(), r])
      );
      const sites = new Map<string, string>(
        (await c.query('SELECT id, name FROM sites WHERE org_id = $1 AND is_active', [ctx.orgId])).rows.map((r) => [r.name.toLowerCase(), r.id])
      );
      const defaultSite = await resolveSite(c, ctx);
      const seen = new Set<string>();
      const valid: Array<z.infer<typeof assetRow> & { money: number | null; siteId: string; cond: ReturnType<typeof parseCondition> }> = [];

      input.forEach((raw, index) => {
        const fail = (message: string) => void errors.push({ index, message });
        const p = assetRow.safeParse(raw);
        if (!p.success) return fail(rowError(p.error));
        const code = p.data.code ? normalizeCode(p.data.code) : null;
        if (code && seen.has(code)) return fail(`El código ${code} está repetido en el archivo.`);
        if (code && existing.get(code)?.status === 'baja') return fail(`El activo ${code} está dado de baja.`);
        const cond = p.data.condition ? parseCondition(p.data.condition) : null;
        if (p.data.condition && !cond) return fail(`Estado "${p.data.condition}" desconocido: usa bueno, regular o dañado.`);
        const given = p.data.value ?? '';
        const money = typeof given === 'number' ? given : given.trim() ? parseMoney(given) : null;
        if ((money === null && String(given).trim()) || (money !== null && (money < 0 || money > 1e12))) return fail(`Valor "${given}" inválido.`);
        const siteId = p.data.site ? sites.get(p.data.site.toLowerCase()) : defaultSite;
        if (!siteId) return fail(`La sede "${p.data.site}" no existe. Créala en Ajustes.`);
        if (code) seen.add(code);
        valid.push({ ...p.data, code, money, cond, siteId });
      });

      await assertAssetCapacity(c, ctx.orgId, valid.filter((v) => !v.code || !existing.has(v.code)).length, clock.now());

      const newCategories: string[] = [];
      let created = 0;
      let updated = 0;
      let seq = existing.size;
      const at = clock.now();
      for (const a of valid) {
        let cat = a.category ? categories.get(a.category.toLowerCase()) : undefined;
        if (a.category && !cat) {
          cat = (await c.query('INSERT INTO asset_categories (org_id, name) VALUES ($1,$2) RETURNING id, name', [ctx.orgId, a.category])).rows[0];
          categories.set(a.category.toLowerCase(), cat!);
          newCategories.push(a.category);
        }
        const prev = a.code ? existing.get(a.code) : undefined;
        if (prev) {
          await c.query(
            `UPDATE assets SET name = $2, category_id = coalesce($3, category_id), brand = coalesce($4, brand), model = coalesce($5, model),
                    serial = coalesce($6, serial), location = coalesce($7, location), "condition" = coalesce($8, "condition"),
                    value = coalesce($9, value), notes = coalesce($10, notes), updated_at = now(3) WHERE id = $1`,
            [prev.id, a.name, cat?.id ?? null, a.brand, a.model, a.serial, a.location, a.cond, a.money, a.notes]
          );
          await addEvent(c, { orgId: ctx.orgId, assetId: prev.id, type: 'ACTUALIZADO', actorId: ctx.userId, at, data: { importado: true } });
          updated++;
          continue;
        }
        let code = a.code;
        while (!code || (code !== a.code && (existing.has(code) || seen.has(code)))) code = suggestAssetCode(cat?.name ?? 'Activo', ++seq);
        seen.add(code);
        const { rows } = await c.query(
          `INSERT INTO assets (org_id, category_id, code, name, brand, model, serial, location, "condition", value, notes, site_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [ctx.orgId, cat?.id ?? null, code, a.name, a.brand, a.model, a.serial, a.location, a.cond ?? 'bueno', a.money, a.notes, a.siteId]
        );
        await addEvent(c, { orgId: ctx.orgId, assetId: rows[0].id, type: 'CREADO', actorId: ctx.userId, at, data: { importado: true } });
        created++;
      }
      return { created, updated, newCategories, errors };
    });
  }

  app.post('/assets/import', { preHandler: app.requireAuth(ROLES.manage), bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const body = z.object({ assets: z.array(z.unknown()).min(1).max(MAX_ROWS), dryRun: z.boolean().default(false) }).parse(req.body);
    return importAssets(ctxOf(req), body.assets, body.dryRun);
  });
}
