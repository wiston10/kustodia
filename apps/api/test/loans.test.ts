import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let token: string;
let laptopCat: string;

beforeAll(async () => {
  t = await setupTestApp(clock);
  token = (await registerOrg(t, 'Instituto Préstamos', 'educacion')).token;
  const cats = (await t.call('GET', '/categories', token)).body.items;
  laptopCat = cats.find((c: any) => c.name === 'Libros').id; // 15 días, sin fotos obligatorias
  for (const [code, fullName] of [['1001', 'Ana'], ['1002', 'Beto'], ['1003', 'Carla']]) {
    await t.call('POST', '/borrowers', token, { code, fullName, groupName: '11A' });
  }
});
afterAll(async () => t?.teardown());

async function newAsset(name: string, extra: Record<string, unknown> = {}) {
  const r = await t.call('POST', '/assets', token, { name, categoryId: laptopCat, ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

describe('préstamo y devolución', () => {
  it('presta con vencimiento por categoría y devuelve a tiempo sin sanción', async () => {
    const asset = await newAsset('Cien años de soledad');
    expect(asset.code).toMatch(/^LIBR-\d{4}$/);
    const out = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1001' });
    expect(out.status).toBe(201);
    expect(new Date(out.body.dueAt).getTime() - new Date(out.body.checkedOutAt).getTime()).toBe(15 * 24 * 3_600_000);
    expect((await t.call('GET', `/assets/${asset.id}`, token)).body.asset.status).toBe('prestado');

    const again = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1002' });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('Ana');

    const back = await t.call('POST', '/loans/return', token, { assetCode: asset.code });
    expect(back.status).toBe(200);
    expect(back.body.sanction).toBeNull();
    expect((await t.call('GET', `/assets/${asset.id}`, token)).body.asset.status).toBe('disponible');

    const hist = (await t.call('GET', `/assets/${asset.id}/history`, token)).body.items.map((e: any) => e.type);
    expect(hist).toEqual(['DEVUELTO', 'PRESTADO', 'CREADO']);
  });

  it('devolver tarde bloquea al prestatario según la política', async () => {
    const asset = await newAsset('Libro tardío');
    await t.call('POST', '/loans/checkout', token, {
      assetCode: asset.code,
      borrowerCode: '1002',
      dueAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
    });
    clock.advanceHours(50); // 49 h tarde → 3 días de bloqueo
    const overdue = await t.call('GET', '/loans?status=overdue', token);
    expect(overdue.body.items.map((l: any) => l.assetCode)).toContain(asset.code);

    const back = await t.call('POST', '/loans/return', token, { assetCode: asset.code });
    expect(back.body.sanction).toMatchObject({ kind: 'bloqueo' });
    const days = (new Date(back.body.sanction.endsAt).getTime() - new Date(back.body.sanction.startsAt).getTime()) / 86_400_000;
    expect(days).toBe(3);

    const other = await newAsset('Otro libro');
    const blocked = await t.call('POST', '/loans/checkout', token, { assetCode: other.code, borrowerCode: '1002' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('BORROWER_BLOCKED');

    // Levantar la sanción permite prestar de nuevo
    const sanctions = (await t.call('GET', '/sanctions', token)).body.items;
    await t.call('POST', `/sanctions/${sanctions[0].id}/lift`, token);
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: other.code, borrowerCode: '1002' })).status).toBe(201);
  });

  it('devolver dañado envía el activo a mantenimiento', async () => {
    const asset = await newAsset('Libro frágil');
    await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1003' });
    const back = await t.call('POST', '/loans/return', token, { assetCode: asset.code, condition: 'danado', notes: 'Pasta rota' });
    expect(back.body.sentToMaintenance).toBe(true);
    const detail = (await t.call('GET', `/assets/${asset.id}`, token)).body;
    expect(detail.asset.status).toBe('mantenimiento');
    expect(detail.openMaintenance.reason).toContain('Pasta rota');
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1001' })).status).toBe(409);

    const closed = await t.call('POST', `/maintenance/${detail.openMaintenance.id}/close`, token, { resolution: 'Se reencuadernó', cost: 15000 });
    expect(closed.status).toBe(200);
    expect((await t.call('GET', `/assets/${asset.id}`, token)).body.asset).toMatchObject({ status: 'disponible', condition: 'bueno' });
  });

  it('respeta el máximo de préstamos abiertos por persona', async () => {
    await t.call('PATCH', '/organization', token, { policy: { maxOpenLoansPerBorrower: 1 } });
    const a1 = await newAsset('Max 1');
    const a2 = await newAsset('Max 2');
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: a1.code, borrowerCode: '1003' })).status).toBe(201);
    const r = await t.call('POST', '/loans/checkout', token, { assetCode: a2.code, borrowerCode: '1003' });
    expect(r.body.error).toBe('LOAN_LIMIT');
    await t.call('POST', '/loans/return', token, { assetCode: a1.code });
    await t.call('PATCH', '/organization', token, { policy: { maxOpenLoansPerBorrower: 3 } });
  });

  it('exige fotos cuando la categoría lo pide', async () => {
    const cats = (await t.call('GET', '/categories', token)).body.items;
    const portatiles = cats.find((c: any) => c.name === 'Portátiles');
    const asset = (await t.call('POST', '/assets', token, { name: 'Lenovo', categoryId: portatiles.id })).body;
    const noPhoto = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1001' });
    expect(noPhoto.status).toBe(400);
    const ok = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1001', photos: [PHOTO] });
    expect(ok.status).toBe(201);
    const full = await t.call('GET', `/loans/${ok.body.id}`, token);
    expect(full.body.photosOut).toHaveLength(1);
    await t.call('POST', '/loans/return', token, { assetCode: asset.code });
  });

  it('guarda la firma, los daños con fotos y el historial de mantenimiento', async () => {
    const cat = (await t.call('POST', '/categories', token, { name: 'Cámaras', requiresSignature: true, defaultLoanHours: 24 })).body;
    // Cambiar un dato no apaga los demás
    expect((await t.call('PATCH', `/categories/${cat.id}`, token, { defaultLoanHours: 48 })).body).toMatchObject({ requiresSignature: true, defaultLoanHours: 48 });
    const asset = (await t.call('POST', '/assets', token, { name: 'Sony A7', categoryId: cat.id })).body;
    const out = { assetCode: asset.code, borrowerCode: '1001' };
    expect((await t.call('POST', '/loans/checkout', token, out)).body.message).toContain('firma');
    const signature = 'data:image/png;base64,iVBORw0KGgo=';
    expect((await t.call('POST', '/loans/checkout', token, { ...out, signature: 'data:text/html;base64,AAAA' })).status).toBe(400);
    const loan = (await t.call('POST', '/loans/checkout', token, { ...out, signature })).body;
    expect(loan).toMatchObject({ hasSignature: true });
    expect(loan.signatureOut).toBeUndefined();

    const back = await t.call('POST', '/loans/return', token, { assetCode: asset.code, damages: ['golpes', 'incompleto'], notes: 'Sin tapa', photos: [PHOTO] });
    expect(back.body).toMatchObject({ sentToMaintenance: true, loan: { conditionIn: 'danado', damages: ['golpes', 'incompleto'] } });
    expect((await t.call('GET', `/loans/${loan.id}`, token)).body).toMatchObject({ signatureOut: signature, photosIn: [PHOTO] });

    const m = (await t.call('GET', `/assets/${asset.id}/maintenance`, token)).body;
    expect(m.items[0]).toMatchObject({ loanId: loan.id, photos: [PHOTO], reason: 'Devuelto dañado: Golpes o rayones, Falta una pieza o accesorio. Sin tapa' });
    await t.call('POST', `/maintenance/${m.items[0].id}/close`, token, { resolution: 'Cambio de tapa', cost: 80000, provider: 'Taller Foto' });
    await t.call('POST', `/assets/${asset.id}/maintenance`, token, { reason: 'Limpieza de sensor', kind: 'preventivo' });
    const after = (await t.call('GET', `/assets/${asset.id}/maintenance`, token)).body;
    expect(after).toMatchObject({ totalCost: 80000, items: [{ kind: 'preventivo' }, { provider: 'Taller Foto', cost: 80000 }] });
  });

  it('dos escaneos simultáneos del mismo activo: solo uno gana', async () => {
    const asset = await newAsset('Concurrente');
    const results = await Promise.all(
      ['1001', '1003', '1001', '1003', '1001'].map((b) => t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: b }))
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    await t.call('POST', '/loans/return', token, { assetCode: asset.code });
  });
});

describe('modo sin conexión', () => {
  it('sincroniza en orden, es idempotente y usa la hora del dispositivo', async () => {
    const asset = await newAsset('Offline');
    const t0 = new Date(clock.now().getTime() - 3 * 3_600_000).toISOString();
    const t1 = new Date(clock.now().getTime() - 1 * 3_600_000).toISOString();
    const ops = [
      { type: 'return', clientId: 'dev1-op-0002', occurredAt: t1, assetCode: asset.code },
      { type: 'checkout', clientId: 'dev1-op-0001', occurredAt: t0, assetCode: asset.code, borrowerCode: '1001' },
      { type: 'checkout', clientId: 'dev1-op-0003', occurredAt: t1, assetCode: 'NO-EXISTE', borrowerCode: '1001' },
    ];
    const first = await t.call('POST', '/loans/sync', token, { operations: ops });
    expect(first.body.results.map((r: any) => [r.clientId, r.ok])).toEqual([
      ['dev1-op-0001', true],
      ['dev1-op-0002', true],
      ['dev1-op-0003', false],
    ]);
    const loan = (await t.call('GET', `/loans/${first.body.results[0].loanId}`, token)).body;
    expect(loan).toMatchObject({ checkedOutAt: t0, returnedAt: t1, recordedOffline: true });

    // Reenviar la misma cola (p. ej. se cortó la conexión antes de recibir la respuesta) no duplica nada
    const second = await t.call('POST', '/loans/sync', token, { operations: ops.slice(0, 2) });
    expect(second.body.results.every((r: any) => r.ok)).toBe(true);
    const count = await t.pool.query('SELECT count(*) n FROM loans WHERE asset_id = $1', [asset.id]);
    expect(count.rows[0].n).toBe(1);
  });

  it('rechaza operaciones del futuro o de hace más de 7 días', async () => {
    const asset = await newAsset('Fechas');
    const future = await t.call('POST', '/loans/checkout', token, {
      assetCode: asset.code, borrowerCode: '1001', clientId: 'fut-000001', occurredAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
    });
    expect(future.status).toBe(400);
    const old = await t.call('POST', '/loans/checkout', token, {
      assetCode: asset.code, borrowerCode: '1001', clientId: 'old-000001', occurredAt: new Date(clock.now().getTime() - 8 * 86_400_000).toISOString(),
    });
    expect(old.status).toBe(400);
  });
});

describe('reservas', () => {
  it('impide reservas cruzadas y que otro se lleve el activo reservado', async () => {
    const asset = await newAsset('Reservable');
    const borrowers = (await t.call('GET', '/borrowers', token)).body.items;
    const ana = borrowers.find((b: any) => b.code === '1001');
    const carla = borrowers.find((b: any) => b.code === '1003');
    const start = new Date(clock.now().getTime() + 2 * 3_600_000);
    const end = new Date(start.getTime() + 4 * 3_600_000);
    const r1 = await t.call('POST', '/reservations', token, { assetId: asset.id, borrowerId: ana.id, startsAt: start.toISOString(), endsAt: end.toISOString() });
    expect(r1.status).toBe(201);
    const r2 = await t.call('POST', '/reservations', token, {
      assetId: asset.id, borrowerId: carla.id, startsAt: new Date(start.getTime() + 3_600_000).toISOString(), endsAt: end.toISOString(),
    });
    expect(r2.body.error).toBe('RESERVED');

    // Carla no puede llevárselo ahora por 15 días porque se cruza con la reserva de Ana
    const steal = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: '1003' });
    expect(steal.body.error).toBe('RESERVED');
    // Pero sí por una hora, antes de la reserva
    const short = await t.call('POST', '/loans/checkout', token, {
      assetCode: asset.code, borrowerCode: '1003', dueAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
    });
    expect(short.status).toBe(201);
    await t.call('POST', '/loans/return', token, { assetCode: asset.code });

    // Ana retira su reserva: queda cumplida
    clock.advanceHours(2);
    const mine = await t.call('POST', '/loans/checkout', token, {
      assetCode: asset.code, borrowerCode: '1001', dueAt: end.toISOString(),
    });
    expect(mine.status).toBe(201);
    const active = (await t.call('GET', `/reservations?assetId=${asset.id}`, token)).body.items;
    expect(active).toHaveLength(0);

    // El calendario muestra la reserva cumplida y el préstamo, y respeta el rango
    const range = (from: Date, to: Date) => `/calendar?from=${from.toISOString()}&to=${to.toISOString()}&assetId=${asset.id}`;
    const cal = (await t.call('GET', range(new Date(start.getTime() - 3_600_000), end), token)).body;
    expect(cal.reservations).toEqual([expect.objectContaining({ status: 'cumplida', assetCode: asset.code, borrowerCode: '1001' })]);
    expect(cal.loans.map((l: any) => l.borrowerCode)).toContain('1001');
    const later = (await t.call('GET', range(new Date(end.getTime() + 3_600_000), new Date(end.getTime() + 7_200_000)), token)).body;
    expect(later).toEqual({ reservations: [], loans: [] });
    expect((await t.call('GET', range(start, new Date(start.getTime() + 90 * 86_400_000)), token)).status).toBe(400);
  });
});

describe('plan e inventario', () => {
  it('no deja pasar del límite de activos del plan', async () => {
    const small = await registerOrg(t, 'Plan pequeño', 'otro');
    // Excepción de 2 activos (el límite sale de las capacidades, no de la columna organizations.asset_limit)
    await t.pool.query(`INSERT INTO org_entitlement_overrides (org_id, kind, value, reason, created_by_name) VALUES ($1, 'asset_limit', '2', 'prueba', 'test')`, [small.org.id]);
    expect((await t.call('POST', '/assets', small.token, { name: 'Uno' })).status).toBe(201);
    expect((await t.call('POST', '/assets', small.token, { name: 'Dos' })).status).toBe(201);
    const third = await t.call('POST', '/assets', small.token, { name: 'Tres' });
    expect(third.status).toBe(402);
    expect(third.body.error).toBe('PLAN_LIMIT');
  });

  it('el panel resume estados, préstamos y vencidos', async () => {
    const d = await t.call('GET', '/dashboard', token);
    expect(d.status).toBe(200);
    expect(d.body.stats.assets.disponible).toBeGreaterThan(0);
    expect(d.body.stats.openLoans).toBeGreaterThan(0);
  });

  it('importa prestatarios en bloque creando o actualizando por código', async () => {
    const r = await t.call('POST', '/borrowers/import', token, {
      borrowers: [
        { code: '1001', fullName: 'Ana María' },
        { code: '2001', fullName: 'Nuevo Uno', email: '' },
        { code: '2002', fullName: 'Nuevo Dos', groupName: '10B' },
      ],
    });
    expect(r.body).toEqual({ created: 2, updated: 1 });
    expect((await t.call('GET', '/borrowers/by-code/1001', token)).body.fullName).toBe('Ana María');
  });
});

describe('copia para trabajar sin internet', () => {
  it('trae lo mínimo, sin datos de contacto, y solo para quien opera', async () => {
    const t = await setupTestApp();
    try {
      const { token } = await registerOrg(t, 'Offline', 'empresa');
      await t.call('POST', '/assets', token, { name: 'Taladro', code: 'T1', value: 999888 });
      await t.call('POST', '/borrowers', token, { code: '7', fullName: 'Ana', email: 'ana@x.co', phone: '3001112233' });
      await t.call('POST', '/loans/checkout', token, { assetCode: 'T1', borrowerCode: '7' });
      const s = await t.call('GET', '/offline/snapshot', token);
      expect(s.body.assets).toEqual([{ code: 'T1', name: 'Taladro', status: 'prestado', categoryId: null, holder: 'Ana' }]);
      expect(s.body.borrowers).toEqual([{ code: '7', cardCode: null, fullName: 'Ana', blocked: false }]);
      expect(JSON.stringify(s.body)).not.toMatch(/ana@x|3001112233|999888/);
      const other = await registerOrg(t, 'Ajena', 'empresa');
      expect((await t.call('GET', '/offline/snapshot', other.token)).body.assets).toEqual([]);
    } finally {
      await t.teardown();
    }
  });
});
