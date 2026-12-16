import type { OfflineOperation, SyncResult } from '@kustodia/shared';

/**
 * Cola de operaciones del escáner hechas sin conexión. Se guarda en el almacenamiento del
 * navegador y se envía a /loans/sync cuando vuelve internet. Cada operación lleva un clientId
 * único, así que reenviarla no duplica préstamos.
 */
export interface QueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface QueuedOperation {
  op: OfflineOperation;
  /** Último error si el servidor la rechazó (queda para revisión manual). */
  error?: string;
}

const KEY = 'kustodia.offlineQueue';

export function newClientId(): string {
  const rnd = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `op-${rnd}`;
}

export function createQueue(storage: QueueStorage) {
  const read = (): QueuedOperation[] => {
    try {
      return JSON.parse(storage.getItem(KEY) ?? '[]');
    } catch {
      return [];
    }
  };
  const write = (items: QueuedOperation[]) => storage.setItem(KEY, JSON.stringify(items));

  return {
    list: read,
    pending: () => read().filter((q) => !q.error),
    rejected: () => read().filter((q) => q.error),
    add(op: OfflineOperation) {
      write([...read(), { op }]);
    },
    discard(clientId: string) {
      write(read().filter((q) => q.op.clientId !== clientId));
    },
    /**
     * Envía las pendientes. Las aceptadas salen de la cola; las rechazadas quedan marcadas con el motivo.
     * Si no hay conexión, no cambia nada y lanza el error.
     */
    async flush(send: (ops: OfflineOperation[]) => Promise<SyncResult[]>): Promise<{ synced: number; rejected: number }> {
      const pending = read().filter((q) => !q.error);
      if (!pending.length) return { synced: 0, rejected: 0 };
      const results = await send(pending.map((q) => q.op));
      const byId = new Map(results.map((r) => [r.clientId, r]));
      let synced = 0;
      let rejected = 0;
      const next: QueuedOperation[] = [];
      for (const q of read()) {
        const r = byId.get(q.op.clientId);
        if (!r) next.push(q);
        else if (r.ok) synced++;
        else {
          rejected++;
          next.push({ ...q, error: r.message ?? r.error ?? 'Rechazada' });
        }
      }
      write(next);
      return { synced, rejected };
    },
  };
}

export type OfflineQueue = ReturnType<typeof createQueue>;
