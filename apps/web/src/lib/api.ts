import type { Organization, User } from '@kustodia/shared';

/** Vacío en la web, que comparte dominio con la API. La app nativa se compila con la dirección del servidor. */
export const API_BASE: string = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body?: Record<string, unknown>
  ) {
    super(message);
  }
  /** Error de red (sin respuesta del servidor): la operación se puede encolar. */
  get isNetwork() {
    return this.status === 0;
  }
}

const tokenStore = (key: string) => ({
  get token() {
    return localStorage.getItem(key);
  },
  set(token: string) {
    localStorage.setItem(key, token);
  },
  clear() {
    localStorage.removeItem(key);
  },
});
type TokenStore = ReturnType<typeof tokenStore>;
/** Sesión del equipo. El portal y el kiosco guardan la suya aparte para no mezclarse en un mismo navegador. */
export const session = tokenStore('kustodia.token');
export const portalSession = tokenStore('kustodia.portal');
export const kioskSession = tokenStore('kustodia.kiosco');

const teamSession = session;
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

interface Options {
  method?: string;
  body?: unknown;
}

async function request(path: string, opts: Options = {}, session: TokenStore = teamSession): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: {
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Sin conexión con el servidor.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && session.token) onUnauthorized();
    throw new ApiError(res.status, data?.error ?? 'ERROR', data?.message ?? `Error ${res.status}`, data ?? undefined);
  }
  return res;
}

const client =
  (store: TokenStore) =>
  async <T = any>(path: string, opts: Options = {}): Promise<T> => {
    const res = await request(path, opts, store);
    return (res.status === 204 ? null : await res.json().catch(() => null)) as T;
  };
export const api = client(session);
export const portalApi = client(portalSession);
export const kioskApi = client(kioskSession);

/** Archivos (informes): con la sesión en la cabecera, que un enlace normal no puede llevar. */
export const apiBlob = async (path: string) => (await request(path)).blob();

export interface SessionInfo {
  user: User;
  org: Organization;
}

export const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
