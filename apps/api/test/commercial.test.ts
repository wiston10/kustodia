import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_PRICES_COP } from '@kustodia/shared';
import { hashPassword } from '../src/lib/password';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let root: string;
const D = 86_400_000;
const at = (days: number) => new Date(clock.now().getTime() + days * D);
const setOrg = (id: string, plan: string, status: string, until: Date | null, extra = '') =>
  t.pool.query(`UPDATE organizations SET plan = $2, billing_status = $3, plan_until = $4 ${extra} WHERE id = $1`, [id, plan, status, until]);

beforeAll(async () => {
  t = await setupTestApp(clock);
  await t.pool.query('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)', ['root@k.test', 'Root', await hashPassword('SuperClave12345', 4)]);
  root = (await t.call('POST', '/platform/login', undefined, { email: 'root@k.test', password: 'SuperClave12345' })).body.token;
});
afterAll(async () => t?.teardown());

describe('consola comercial', () => {
  it('estima el ingreso recurrente y señala pruebas, renovaciones y candidatas a subir', async () => {
    const pro = await registerOrg(t, 'Paga Pro', 'empresa');
    const basico = await registerOrg(t, 'Paga Básico', 'empresa');
    const prueba = await registerOrg(t, 'En Prueba', 'empresa');
    const llena = await registerOrg(t, 'Casi Llena', 'empresa');
    const vencida = await registerOrg(t, 'Vencida', 'empresa');
    await setOrg(pro.org.id, 'pro', 'activa', at(10));
    await setOrg(basico.org.id, 'basico', 'activa', at(40));
    await setOrg(prueba.org.id, 'pro', 'prueba', at(3));
    await setOrg(llena.org.id, 'gratis', 'ninguna', null, ', asset_limit = 5');
    await setOrg(vencida.org.id, 'pro', 'activa', at(-1)); // venció: ya no cuenta como pago
    for (let i = 1; i <= 4; i++) await t.call('POST', '/assets', llena.token, { name: `Activo ${i}`, code: `C${i}` });
    await t.pool.query(`INSERT INTO payments (org_id, provider, reference, plan, months, amount_cop, status, paid_at) VALUES ($1,'wompi','ref-1','pro',1,149000,'aprobado',$2), ($1,'simulado','ref-2','pro',1,149000,'aprobado',$2)`, [pro.org.id, at(-2)]);

    const c = (await t.call('GET', '/platform/commercial', root)).body;
    expect(c.mrrCop).toBe(DEFAULT_PLAN_PRICES_COP.pro + DEFAULT_PLAN_PRICES_COP.basico);
    expect(c.counts).toMatchObject({ organizations: 5, paying: 2, trials: 1 });
    expect(c.revenue).toMatchObject({ last30Cop: 149000, payments30: 1 });
    expect(c.byPlan.find((p: any) => p.plan === 'pro')).toMatchObject({ organizations: 3, paying: 1, mrrCop: DEFAULT_PLAN_PRICES_COP.pro });
    expect(c.trialsEnding.map((o: any) => o.name)).toEqual(['En Prueba']);
    expect(c.renewals.map((o: any) => o.name)).toEqual(['Paga Pro']);
    expect(c.nearLimit.map((o: any) => o.name)).toEqual(['Casi Llena']);
  });

  it('solo la ve el super admin', async () => {
    const o = await registerOrg(t, 'Curiosa', 'empresa');
    expect((await t.call('GET', '/platform/commercial', o.token)).status).toBe(403);
    expect((await t.call('GET', '/platform/commercial')).status).toBe(401);
  });
});
