import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let orgId: string;
let ana: string;
let asset: any;
const H = 3_600_000;
const inHours = (h: number) => new Date(clock.now().getTime() + h * H).toISOString();

// Servidor del cliente que recibe los webhooks
let received: any[] = [];
const receiver = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => (received.push(JSON.parse(body)), res.writeHead(200).end()));
});

beforeAll(async () => {
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  t = await setupTestApp(clock, { webhooksAllowPrivate: true });
  const o = await registerOrg(t, 'Eventos SA', 'empresa');
  owner = o.token;
  orgId = o.org.id;
  ana = (await t.call('POST', '/borrowers', owner, { code: '1', fullName: 'Ana' })).body.id;
  asset = (await t.call('POST', '/assets', owner, { name: 'Taladro', code: 'T1' })).body;
});
afterAll(async () => {
  await t?.teardown();
  receiver.close();
});
beforeEach(() => (received = []));

const events = async (query = '', tk = owner) => (await t.call('GET', `/events${query}`, tk)).body;

describe('eventos de dominio', () => {
  it('cada hecho de negocio queda como evento, con su entidad, versión y quién lo hizo', async () => {
    const loan = (await t.call('POST', '/loans/checkout', owner, { assetCode: 'T1', borrowerCode: '1' })).body;
    const { items } = await events();
    expect(items[0]).toMatchObject({ type: 'prestamo.creado', version: 1, entity: 'prestamo', entityId: loan.id, assetId: asset.id, borrowerId: ana, loanId: loan.id });
    expect(items[0].actorName).toBeTruthy();
    expect(items[0].id).toMatch(/^evt_\d+$/);
    // El alta del activo también es un evento, de la entidad activo
    expect(items.find((e: any) => e.type === 'activo.creado')).toMatchObject({ entity: 'activo', entityId: asset.id });
    await t.call('POST', '/loans/return', owner, { assetCode: 'T1' });
  });

  it('se leen en orden con un cursor, sin perder ni repetir', async () => {
    const all = (await events('?after=0&limit=500')).items;
    expect(all.length).toBeGreaterThanOrEqual(3);
    const ids = all.map((e: any) => Number(e.id.slice(4)));
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    const first = await events('?after=0&limit=2');
    const rest = await events(`?after=${first.next}&limit=500`);
    expect([...first.items, ...rest.items].map((e: any) => e.id)).toEqual(all.map((e: any) => e.id));
    // Al final, next se queda donde iba para volver a preguntar después
    const end = await events(`?after=${rest.next}`);
    expect(end).toEqual({ items: [], next: rest.next });
    expect((await events('?type=prestamo.devuelto')).items.every((e: any) => e.type === 'prestamo.devuelto')).toBe(true);
    expect((await t.call('GET', '/events?after=abc', owner)).status).toBe(400);
  });

  it('solicitudes, reservas, sanciones e incidencias también emiten eventos', async () => {
    const cat = (await t.call('POST', '/categories', owner, { name: 'Con visto bueno', defaultLoanHours: 24, requiresApproval: true })).body.id;
    await t.call('POST', '/assets', owner, { name: 'Dron', code: 'D1', categoryId: cat });
    const r1 = (await t.call('POST', '/requests', owner, { assetCode: 'D1', borrowerCode: '1', endsAt: inHours(5) })).body;
    await t.call('POST', `/requests/${r1.id}/reject`, owner, { note: 'No' });
    const forReq = (await events(`?entityId=${r1.id}`)).items.map((e: any) => e.type);
    expect(forReq).toEqual(['solicitud.rechazada', 'solicitud.creada']);

    const res = (await t.call('POST', '/reservations', owner, { assetId: asset.id, borrowerId: ana, startsAt: inHours(48), endsAt: inHours(50) })).body;
    await t.call('POST', `/reservations/${res.id}/cancel`, owner);
    expect((await events(`?entityId=${res.id}`)).items.map((e: any) => e.type)).toEqual(['reserva.cancelada', 'reserva.creada']);

    await t.call('POST', '/sanctions', owner, { borrowerId: ana, kind: 'advertencia', reason: 'Llegó tarde' });
    expect((await events('?type=persona.sancionada')).items[0]).toMatchObject({ entity: 'persona', entityId: ana, assetId: null, payload: { tipo: 'advertencia', motivo: 'Llegó tarde' } });

    const users = (await t.call('GET', '/incidents/assignees', owner)).body.items;
    const inc = (await t.call('POST', '/incidents', owner, { kind: 'falla', assetId: asset.id, title: 'No enciende', assignedTo: users[0].id })).body;
    expect((await events(`?entityId=${inc.id}`)).items.map((e: any) => e.type).sort()).toEqual(['incidencia.abierta', 'incidencia.asignada']);
  });

  it('los webhooks reciben eventos sin activo y llevan la entidad y la versión', async () => {
    const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
    await t.call('POST', '/webhooks', owner, { url, events: ['persona.sancionada', 'solicitud.creada'] });
    await t.call('POST', '/sanctions', owner, { borrowerId: ana, kind: 'advertencia', reason: 'Otra vez tarde' });
    await t.app.jobs.run();
    expect(received).toHaveLength(1);
    const ev = (await events('?type=persona.sancionada')).items[0];
    expect(received[0]).toMatchObject({ id: ev.id, evento: 'persona.sancionada', version: 1, entidad: 'persona', entidadId: ana, datos: { activo: null, persona: { nombre: 'Ana' } } });
  });

  it('el catálogo lista todos los eventos y su entidad', async () => {
    const cat = (await t.call('GET', '/events/catalog', owner)).body;
    expect(cat.version).toBe(1);
    expect(cat.items.find((i: any) => i.type === 'solicitud.aprobada')).toMatchObject({ entity: 'solicitud' });
    expect(cat.items.find((i: any) => i.type === 'mantenimiento.iniciado')).toMatchObject({ entity: 'activo' });
  });

  it('cada organización ve solo los suyos; se leen con llave de gestión y requieren el plan con API', async () => {
    const other = await registerOrg(t, 'Otra org', 'empresa');
    expect((await events('?after=0', other.token)).items).toEqual([]);
    const gestion = (await t.call('POST', '/api-keys', owner, { name: 'Lector', scope: 'gestion' })).body;
    const lectura = (await t.call('POST', '/api-keys', owner, { name: 'Solo ver', scope: 'lectura' })).body;
    const withKey = (k: string) => t.app.inject({ method: 'GET', url: '/api/v1/events?limit=1', headers: { authorization: `Bearer ${k}` } });
    expect((await withKey(gestion.key)).statusCode).toBe(200);
    expect((await withKey(lectura.key)).statusCode).toBe(403);
    await setTestPlan(t, other.org.id, 'basico');
    expect((await t.call('GET', '/events', other.token)).status).toBe(402);
  });

  it('al anonimizar a una persona sus eventos quedan sin detalle', async () => {
    expect((await t.call('POST', `/borrowers/${ana}/anonymize`, owner)).status).toBe(200);
    const mine = (await events('?type=persona.sancionada')).items;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e: any) => Object.keys(e.payload).length === 0)).toBe(true);
  });

  it('se guardan 180 días', async () => {
    void orgId;
    clock.advanceHours(24 * 181);
    await t.app.jobs.run();
    expect((await events('?after=0')).items).toEqual([]);
  });
});
