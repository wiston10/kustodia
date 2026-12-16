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
    const count = await t.pool.query('SELECT count(*)::int n FROM loans WHERE asset_id = $1', [asset.id]);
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
  });
});

describe('plan e inventario', () => {
  it('no deja pasar del límite de activos del plan', async () => {
    const small = await registerOrg(t, 'Plan pequeño', 'otro');
    await t.pool.query('UPDATE organizations SET asset_limit = 2 WHERE id = $1', [small.org.id]);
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
