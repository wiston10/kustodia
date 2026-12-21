import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => (t = await setupTestApp()));
afterAll(async () => t?.teardown());

describe('importación de activos', () => {
  it('prueba sin guardar, crea categorías, genera códigos y actualiza por código', async () => {
    const { token } = await registerOrg(t, 'Importa', 'empresa');
    const assets = [
      { name: 'Taladro', code: 'T-1', category: 'herramientas', value: '$ 350.000', condition: 'Bueno' },
      { name: 'Drone', category: 'Drones', serial: 'DJI-9' },
      { name: 'Drone 2', category: 'drones' },
      { name: 'Repetido', code: 'T-1' },
      { name: 'Raro', condition: 'quién sabe' },
      { code: 'SIN-NOMBRE' },
    ];
    const preview = await t.call('POST', '/assets/import', token, { assets, dryRun: true });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ created: 3, updated: 0, newCategories: ['Drones'] });
    expect(preview.body.errors.map((e: any) => e.index)).toEqual([3, 4, 5]);
    expect((await t.call('GET', '/assets', token)).body.total).toBe(0);

    expect((await t.call('POST', '/assets/import', token, { assets })).body.created).toBe(3);
    const items = (await t.call('GET', '/assets', token)).body.items;
    expect(items.map((a: any) => a.code)).toEqual(['DRON-0001', 'DRON-0002', 'T-1']);
    expect(items[2]).toMatchObject({ categoryName: 'Herramientas', value: 350000 });

    const again = await t.call('POST', '/assets/import', token, { assets: [{ name: 'Taladro percutor', code: 'T-1' }] });
    expect(again.body).toMatchObject({ created: 0, updated: 1 });
    expect((await t.call('GET', '/assets/by-code/T-1', token)).body.asset).toMatchObject({ name: 'Taladro percutor', value: 350000 });
  });

  it('respeta el límite del plan sin importar a medias', async () => {
    const { token } = await registerOrg(t, 'Grande', 'empresa', undefined, 'basico');
    const assets = Array.from({ length: 501 }, (_, i) => ({ name: `Silla ${i}` }));
    const r = await t.call('POST', '/assets/import', token, { assets });
    expect(r.status).toBe(402);
    expect((await t.call('GET', '/assets', token)).body.total).toBe(0);
    expect((await t.call('POST', '/assets/import', token, { assets: assets.slice(1) })).body.created).toBe(500);
  });
});

describe('importación de personas', () => {
  it('informa las filas malas e importa las demás', async () => {
    const { token } = await registerOrg(t, 'Gente', 'empresa');
    const r = await t.call('POST', '/borrowers/import', token, {
      borrowers: [{ code: '1', fullName: 'Ana' }, { code: '2', fullName: 'Beto', email: 'no-es-correo' }, { code: '1', fullName: 'Otra' }],
    });
    expect(r.body).toMatchObject({ created: 1, updated: 0 });
    expect(r.body.errors.map((e: any) => [e.index, e.message])).toEqual([[1, 'correo: dato inválido.'], [2, 'El código 1 está repetido en el archivo.']]);
  });
});
