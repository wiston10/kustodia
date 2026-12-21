import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let slug: string;
let ana: string;
let portal: string;
const TEXT = 'Política de datos de prueba. '.repeat(10);

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t);
  owner = o.token;
  slug = o.org.slug;
  await t.call('POST', '/assets', owner, { code: 'A1', name: 'Dron' });
  ana = (await t.call('POST', '/borrowers', owner, { code: '1098', fullName: 'Ana Pérez', email: 'ana@demo.co' })).body.id;
  await t.call('PATCH', '/portal/settings', owner, { enabled: true });
  const link = (await t.call('POST', `/borrowers/${ana}/portal-link`, owner)).body.url.split('#')[1];
  portal = (await t.call('POST', '/portal/link', undefined, { token: link })).body.token;
});
afterAll(() => t?.teardown());

describe('marca blanca', () => {
  it('cambia nombre, color y logo, y rechaza lo que no sirve', async () => {
    expect((await t.call('PATCH', '/branding', owner, { color: '#ffee00' })).status).toBe(400);
    expect((await t.call('PATCH', '/branding', owner, { logo: 'data:image/svg+xml;base64,PHN2Zy8+' })).status).toBe(400);
    expect((await t.call('PATCH', '/branding', owner, { logo: 'data:image/png;base64,PHN2Zz48c2NyaXB0Pg==' })).status).toBe(400);
    await t.call('PATCH', '/branding', owner, { name: 'Presta Fácil', color: '#1d4ed8', logo: PHOTO });
    expect((await t.call('GET', `/branding?slug=${slug}`)).body).toMatchObject({ name: 'Presta Fácil', color: '#1d4ed8', orgName: 'Colegio Demo' });
    expect((await t.call('GET', '/branding')).body.name).toBeNull();
  });

  it('el super admin activa un dominio propio y la marca sale por ese dominio', async () => {
    const admin = (await t.pool.query(`INSERT INTO platform_admins (email, name, password_hash) VALUES ('s@k.co', 'S', 'x') RETURNING id`)).rows[0].id;
    const tk = t.app.jwt.sign({ sub: admin, orgId: '', role: 'owner', name: 'S', kind: 'platform' });
    const org = (await t.call('GET', '/platform/organizations', tk)).body[0].id;
    expect((await t.call('PATCH', `/platform/organizations/${org}`, tk, { customDomain: 'https://x.co/a', reason: 'Prueba de dominio' })).status).toBe(400);
    expect((await t.call('PATCH', `/platform/organizations/${org}`, tk, { customDomain: 'Prestamos.Demo.co', reason: 'Dominio propio contratado' })).body.customDomain).toBe('prestamos.demo.co');
    expect((await t.call('GET', '/branding', undefined, undefined, { host: 'prestamos.demo.co' })).body.name).toBe('Presta Fácil');
    expect((await t.call('GET', '/portal/settings', owner)).body.url).toBe(`https://prestamos.demo.co/portal/${slug}`);
    await t.call('PATCH', `/platform/organizations/${org}`, tk, { isActive: true, reason: 'Reactivación' });
    expect((await t.call('GET', '/portal/settings', owner)).body.url).toContain('prestamos.demo.co'); // lo que no viene no cambia
    expect((await t.call('PATCH', `/platform/organizations/${org}`, tk, { customDomain: '', reason: 'Quitar dominio' })).body.customDomain).toBeNull();
  });
});

describe('habeas data', () => {
  it('exige la autorización cuando se pide, y vale la que da la persona en el portal', async () => {
    expect((await t.call('PATCH', '/privacy', owner, { requireConsent: true })).status).toBe(409);
    expect((await t.call('GET', `/public/privacy/${slug}`)).status).toBe(404);
    const draft = (await t.call('GET', '/privacy', owner)).body.draft;
    expect((await t.call('POST', '/privacy/policy', owner, { text: draft })).body.message).toMatch(/corchetes/);
    expect((await t.call('POST', '/privacy/policy', owner, { text: TEXT })).body.version).toBe(1);
    await t.call('PATCH', '/privacy', owner, { requireConsent: true });
    expect((await t.call('GET', `/public/privacy/${slug}`)).body.version).toBe(1);

    const out = () => t.call('POST', '/loans/checkout', owner, { assetCode: 'A1', borrowerCode: '1098', personPhoto: PHOTO, notes: 'Hija de Marta' });
    expect((await out()).body.error).toBe('BORROWER_BLOCKED');
    expect((await t.call('POST', '/portal/consent', portal, { version: 2 })).status).toBe(409);
    await t.call('POST', '/portal/consent', portal, { version: 1 });
    expect((await t.call('GET', '/portal/me', portal)).body.privacy).toMatchObject({ version: 1, consented: true });
    expect((await out()).status).toBe(201);

    // Un cambio importante vuelve a pedirla; uno menor no
    await t.call('POST', '/privacy/policy', owner, { text: TEXT + 'Dos.' });
    expect((await t.call('GET', '/portal/me', portal)).body.privacy.consented).toBe(true);
    await t.call('POST', '/privacy/policy', owner, { text: TEXT + 'Tres.', renew: true });
    expect((await t.call('GET', '/portal/me', portal)).body.privacy.consented).toBe(false);
  });

  it('cuenta el plazo legal y avisa cuando se vence', async () => {
    const r = (await t.call('POST', '/portal/privacy-requests', portal, { kind: 'consulta' })).body;
    expect(r.dueOn).toBe('2026-12-30'); // 10 días hábiles desde el miércoles 16
    clock.set(new Date('2026-12-31T15:00:00Z'));
    const checks = async () => (await t.call('GET', '/privacy', owner)).body.checks.find((c: any) => c.key === 'plazos').ok;
    expect(await checks()).toBe(false);
    await t.call('POST', `/privacy/requests/${r.id}/close`, owner, { response: 'Te enviamos la copia.' });
    expect(await checks()).toBe(true);
    const mine = (await t.call('GET', '/portal/my-data', portal)).body;
    expect(mine.persona.nombre).toBe('Ana Pérez');
    expect(mine.prestamos[0].foto).toBe(PHOTO);
  });

  it('borra las fotos de personas al cumplirse el plazo', async () => {
    await t.call('POST', '/loans/return', owner, { assetCode: 'A1' });
    await t.call('PATCH', '/privacy', owner, { imageRetentionDays: 5 });
    const { createPrivacy } = await import('../src/modules/privacy');
    const { createDb } = await import('../src/db/db');
    const p = createPrivacy(createDb(t.pool), clock);
    const photo = async () => (await t.pool.query('SELECT person_photo FROM loans')).rows[0].person_photo;
    await p.purgeImages();
    expect(await photo()).toBe(PHOTO);
    clock.advanceHours(24 * 6);
    await p.purgeImages();
    expect(await photo()).toBeNull();
  });

  it('anonimiza sin dejar rastro del nombre ni del documento, y conserva el historial', async () => {
    const other = (await registerOrg(t, 'Otra')).token;
    expect((await t.call('POST', `/borrowers/${ana}/anonymize`, other)).status).toBe(404);
    expect((await t.call('GET', `/borrowers/${ana}/data-export`, other)).status).toBe(404);
    await expect(t.pool.query(`UPDATE audit_log SET data = '{}'`)).rejects.toThrow(/auditoría/);
    expect((await t.call('POST', `/borrowers/${ana}/anonymize`, owner)).status).toBe(200);
    await expect(t.pool.query(`UPDATE audit_log SET data = '{}'`)).rejects.toThrow(/auditoría/);

    // Cada fila de cada tabla, con todas sus columnas unidas en un texto
    const { rows: cols } = await t.pool.query(
      `SELECT table_name AS t, GROUP_CONCAT(CONCAT('CAST("', column_name, '" AS CHAR)') SEPARATOR ', ') AS c
         FROM information_schema.columns WHERE table_schema = DATABASE() GROUP BY table_name`
    );
    for (const { t: table, c } of cols) {
      const row = `CONCAT_WS('|', ${c})`;
      const found = await t.pool.query(`SELECT ${row} AS x FROM "${table}" WHERE ${row} LIKE '%Ana P%' OR ${row} LIKE '%1098%' OR ${row} LIKE '%ana@demo%' OR ${row} LIKE '%Marta%'`);
      expect(found.rows, table).toEqual([]);
    }
    expect((await t.call('GET', '/loans?status=closed', owner)).body.items[0].borrowerName).toBe('Persona anonimizada');
    expect((await t.call('GET', '/portal/me', portal)).status).toBe(401);
  });
});
