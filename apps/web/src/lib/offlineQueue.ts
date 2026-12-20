import type { OfflineOperation, SyncResult } from '@kustodia/shared';
import { get, update } from 'idb-keyval';

/**
 * Cola de operaciones del escáner hechas sin conexión. Se guarda en IndexedDB (las fotos no caben en
 * localStorage) y se envía a /loans/sync cuando vuelve internet. Cada operación lleva un clientId
 * único, así que reenviarla no duplica préstamos.
 */
export interface QueuedOperation {
  op: OfflineOperation;
  /** Organización con la que se hizo: en un equipo compartido no se envía con la sesión de otra. */
  orgId?: string;
  /** Último error si el servidor la rechazó (queda para revisión manual). */
  error?: string;
}

/** Dónde se guarda. `update` es atómico para que dos pestañas no se pisen. */
export interface QueueStore {
  read(): Promise<QueuedOperation[]>;
  update(fn: (items: QueuedOperation[]) => QueuedOperation[]): Promise<void>;
}

const KEY = 'kustodia.offlineQueue';

export const idbStore: QueueStore = {
  async read() {
    return (await get<QueuedOperation[]>(KEY)) ?? [];
  },
  update: (fn) => update<QueuedOperation[]>(KEY, (old) => fn(old ?? [])),
};

/** Pasa a IndexedDB lo que una versión anterior haya dejado en localStorage. */
export async function migrateLegacy(storage: Pick<Storage, 'getItem' | 'removeItem'>, store: QueueStore) {
  const raw = storage.getItem(KEY);
  if (!raw) return;
  let legacy: QueuedOperation[] = [];
  try {
    legacy = JSON.parse(raw);
  } catch {
    /* ilegible: no hay nada que rescatar */
  }
  if (legacy.length) {
    await store.update((items) => [...legacy.filter((l) => !items.some((i) => i.op.clientId === l.op.clientId)), ...items]);
  }
  storage.removeItem(KEY); // solo después de guardarlo bien
}

export function newClientId(): string {
  const rnd = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `op-${rnd}`;
}

const BATCH_OPS = 50;
const BATCH_CHARS = 8 * 1024 * 1024; // la API acepta hasta 20 MB por envío

/** Primer lote en orden: limitado por cantidad y por peso (las fotos pesan). */
export function nextBatch(ops: OfflineOperation[]): OfflineOperation[] {
  const batch: OfflineOperation[] = [];
  let size = 0;
  for (const op of ops) {
    size += JSON.stringify(op).length;
    if (batch.length && (batch.length >= BATCH_OPS || size > BATCH_CHARS)) break;
    batch.push(op);
  }
  return batch;
}

export function createQueue(store: QueueStore = idbStore) {
  let items: QueuedOperation[] = []; // copia en memoria para pintar sin esperar
  let orgId: string | undefined;
  const mine = (q: QueuedOperation) => !q.orgId || q.orgId === orgId;
  const refresh = async () => void (items = await store.read());

  return {
    refresh,
    setOrg: (id: string | undefined) => void (orgId = id),
    pending: () => items.filter((q) => mine(q) && !q.error),
    rejected: () => items.filter((q) => mine(q) && q.error),
    async add(op: OfflineOperation) {
      await store.update((old) => [...old, { op, orgId }]);
      await refresh();
    },
    async discard(clientId: string) {
      await store.update((old) => old.filter((q) => q.op.clientId !== clientId));
      await refresh();
    },
    /**
     * Envía las pendientes por lotes y en orden. Las aceptadas salen de la cola; las rechazadas quedan marcadas
     * con el motivo. Si no hay conexión, lo que falte por enviar no cambia y lanza el error.
     */
    async flush(send: (ops: OfflineOperation[]) => Promise<SyncResult[]>): Promise<{ synced: number; rejected: number }> {
      let synced = 0;
      let rejected = 0;
      await refresh();
      for (;;) {
        const batch = nextBatch(items.filter((q) => mine(q) && !q.error).map((q) => q.op));
        if (!batch.length) break;
        const byId = new Map((await send(batch)).map((r) => [r.clientId, r]));
        const done = batch.filter((op) => byId.has(op.clientId));
        await store.update((old) =>
          old.flatMap((q) => {
            const r = byId.get(q.op.clientId);
            return !r ? [q] : r.ok ? [] : [{ ...q, error: r.message ?? r.error ?? 'Rechazada' }];
          })
        );
        for (const op of done) byId.get(op.clientId)!.ok ? synced++ : rejected++;
        await refresh();
        if (!done.length) break; // el servidor no respondió por ninguna: se reintenta luego
      }
      return { synced, rejected };
    },
  };
}

export type OfflineQueue = ReturnType<typeof createQueue>;
