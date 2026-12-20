import { normalizeCode, type OfflineAsset, type OfflineOperation, type OfflineSnapshot } from '@kustodia/shared';
import { del, get, set } from 'idb-keyval';
import { api, type SessionInfo } from './api';

/** Copia reducida del inventario y las personas para escanear sin internet. Se borra al salir. */
const SNAPSHOT = 'kustodia.snapshot';
const SESSION = 'kustodia.session';
let memory: OfflineSnapshot | null = null;

export async function refreshSnapshot() {
  memory = await api<OfflineSnapshot>('/offline/snapshot');
  await set(SNAPSHOT, memory);
}

export async function snapshot(): Promise<OfflineSnapshot | null> {
  return (memory ??= (await get<OfflineSnapshot>(SNAPSHOT)) ?? null);
}

/** Cómo está el activo según la copia, contando lo que se hizo sin conexión y aún no se envía. */
export function findAsset(snap: OfflineSnapshot, pending: OfflineOperation[], code: string): OfflineAsset | null {
  const wanted = normalizeCode(code);
  const asset = snap.assets.find((a) => a.code === wanted);
  if (!asset) return null;
  return pending
    .filter((op) => normalizeCode(op.assetCode) === wanted)
    .reduce<OfflineAsset>(
      (a, op) =>
        op.type === 'checkout'
          ? { ...a, status: 'prestado', holder: findBorrower(snap, op.borrowerCode)?.fullName ?? op.borrowerCode }
          : { ...a, status: op.damages?.length || op.condition === 'danado' ? 'mantenimiento' : 'disponible', holder: null },
      asset
    );
}

export const findBorrower = (snap: OfflineSnapshot, code: string) => {
  const wanted = code.trim().toLowerCase();
  return snap.borrowers.find((b) => b.code.toLowerCase() === wanted) ?? snap.borrowers.find((b) => b.cardCode?.toLowerCase() === wanted) ?? null;
};

/** Última sesión conocida: permite abrir la app sin internet. El servidor sigue validando todo al sincronizar. */
export const cachedSession = {
  get(): SessionInfo | null {
    try {
      return JSON.parse(localStorage.getItem(SESSION) ?? 'null');
    } catch {
      return null;
    }
  },
  set: (s: SessionInfo) => localStorage.setItem(SESSION, JSON.stringify(s)),
  async clear() {
    localStorage.removeItem(SESSION);
    memory = null;
    await del(SNAPSHOT);
  },
};
