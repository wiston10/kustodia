import { describe, expect, it } from 'vitest';
import { createQueue, newClientId } from '../src/lib/offlineQueue';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

const op = (clientId: string, type: 'checkout' | 'return' = 'checkout') =>
  type === 'checkout'
    ? { type, clientId, occurredAt: '2026-12-16T10:00:00Z', assetCode: 'A1', borrowerCode: 'P1' }
    : { type, clientId, occurredAt: '2026-12-16T11:00:00Z', assetCode: 'A1' };

describe('cola sin conexión', () => {
  it('guarda, envía y saca lo aceptado; deja marcado lo rechazado', async () => {
    const q = createQueue(memoryStorage());
    q.add(op('c1'));
    q.add(op('c2', 'return'));
    q.add(op('c3'));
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
    q.discard('c3');
    expect(q.list()).toHaveLength(0);
  });

  it('si falla la red no pierde nada', async () => {
    const q = createQueue(memoryStorage());
    q.add(op('c1'));
    await expect(q.flush(async () => Promise.reject(new Error('offline')))).rejects.toThrow();
    expect(q.pending()).toHaveLength(1);
  });

  it('lo agregado durante el envío no se pierde', async () => {
    const q = createQueue(memoryStorage());
    q.add(op('c1'));
    await q.flush(async () => {
      q.add(op('c2'));
      return [{ clientId: 'c1', ok: true }];
    });
    expect(q.pending().map((x) => x.op.clientId)).toEqual(['c2']);
  });

  it('genera identificadores únicos', () => {
    expect(newClientId()).not.toBe(newClientId());
  });
});
