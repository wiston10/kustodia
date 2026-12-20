import 'fake-indexeddb/auto';
import { clear } from 'idb-keyval';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OfflineOperation, OfflineSnapshot } from '@kustodia/shared';
import { findAsset, findBorrower } from '../src/lib/offlineData';
import { createQueue, idbStore, migrateLegacy, newClientId, nextBatch } from '../src/lib/offlineQueue';

const op = (clientId: string, type: 'checkout' | 'return' = 'checkout'): OfflineOperation =>
  type === 'checkout'
    ? { type, clientId, occurredAt: '2026-12-16T10:00:00Z', assetCode: 'A1', borrowerCode: 'P1' }
    : { type, clientId, occurredAt: '2026-12-16T11:00:00Z', assetCode: 'A1' };
const ok = async (ops: OfflineOperation[]) => ops.map((o) => ({ clientId: o.clientId, ok: true }));

beforeEach(() => clear());

describe('cola sin conexión', () => {
  it('guarda, envía y saca lo aceptado; deja marcado lo rechazado', async () => {
    const q = createQueue();
    await q.add(op('c1'));
    await q.add(op('c2', 'return'));
    await q.add(op('c3'));
    const res = await q.flush(async (ops) => {
      expect(ops.map((o) => o.clientId)).toEqual(['c1', 'c2', 'c3']);
      return [
        { clientId: 'c1', ok: true },
        { clientId: 'c2', ok: true },
        { clientId: 'c3', ok: false, error: 'NOT_FOUND', message: 'No existe' },
      ];
    });
    expect(res).toEqual({ synced: 2, rejected: 1 });
    expect(q.pending()).toHaveLength(0);
    expect(q.rejected()[0]).toMatchObject({ op: { clientId: 'c3' }, error: 'No existe' });
    await q.discard('c3');
    expect(await idbStore.read()).toHaveLength(0);
  });

  it('si falla la red no pierde nada, ni al cerrar y abrir la app', async () => {
    const q = createQueue();
    await q.add(op('c1'));
    await expect(q.flush(async () => Promise.reject(new Error('offline')))).rejects.toThrow();
    const reopened = createQueue();
    await reopened.refresh();
    expect(reopened.pending()).toHaveLength(1);
  });

  it('lo agregado durante el envío también se envía, y dos pestañas no se pisan', async () => {
    const q = createQueue();
    const other = createQueue();
    await q.add(op('c1'));
    const sent: string[] = [];
    await q.flush(async (ops) => {
      if (!sent.length) await other.add(op('c2'));
      sent.push(...ops.map((o) => o.clientId));
      return ok(ops);
    });
    expect(sent).toEqual(['c1', 'c2']);
    expect(await idbStore.read()).toHaveLength(0);
  });

  it('no envía lo de una organización con la sesión de otra', async () => {
    const q = createQueue();
    q.setOrg('org-a');
    await q.add(op('c1'));
    q.setOrg('org-b');
    expect(q.pending()).toHaveLength(0);
    expect(await q.flush(ok)).toEqual({ synced: 0, rejected: 0 });
    q.setOrg('org-a');
    expect(await q.flush(ok)).toEqual({ synced: 1, rejected: 0 });
  });

  it('no se queda dando vueltas si el servidor no responde por las operaciones', async () => {
    const q = createQueue();
    await q.add(op('c1'));
    expect(await q.flush(async () => [])).toEqual({ synced: 0, rejected: 0 });
    expect(q.pending()).toHaveLength(1);
  });

  it('rescata lo que quedó en localStorage en la versión anterior', async () => {
    const m = new Map([['kustodia.offlineQueue', JSON.stringify([{ op: op('viejo') }])]]);
    const storage = { getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) };
    await migrateLegacy(storage, idbStore);
    await migrateLegacy(storage, idbStore);
    expect((await idbStore.read()).map((q) => q.op.clientId)).toEqual(['viejo']);
    expect(m.size).toBe(0);
  });

  it('parte los envíos grandes sin cambiar el orden', () => {
    const many = Array.from({ length: 120 }, (_, i) => op(`c${i}`));
    expect(nextBatch(many).map((o) => o.clientId)).toEqual(many.slice(0, 50).map((o) => o.clientId));
    const heavy = many.slice(0, 3).map((o) => ({ ...o, photos: ['x'.repeat(5 * 1024 * 1024)] }));
    expect(nextBatch(heavy)).toHaveLength(1);
  });

  it('genera identificadores únicos', () => {
    expect(newClientId()).not.toBe(newClientId());
  });
});

describe('consulta sin conexión', () => {
  const snap: OfflineSnapshot = {
    at: '2026-12-16T09:00:00Z',
    assets: [{ code: 'A1', name: 'Portátil', status: 'disponible', categoryId: null, holder: null }],
    borrowers: [{ code: 'P1', fullName: 'Ana', blocked: false }],
    categories: [],
  };
  it('suma a la copia lo hecho sin conexión', () => {
    expect(findAsset(snap, [], ' A1 ')).toMatchObject({ name: 'Portátil', status: 'disponible' });
    expect(findAsset(snap, [op('1')], 'A1')).toMatchObject({ status: 'prestado', holder: 'Ana' });
    expect(findAsset(snap, [op('1'), op('2', 'return')], 'A1')).toMatchObject({ status: 'disponible', holder: null });
    expect(findAsset(snap, [], 'NO')).toBeNull();
    expect(findBorrower(snap, 'p1')?.fullName).toBe('Ana');
  });
});
