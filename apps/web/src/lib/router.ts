import type { ScanPreset } from '../pages/Scan';
import type { Picked } from '../pages/Pickers';

/**
 * Rutas de la app con sesión. Cada pantalla tiene su dirección (/activos/123, /ajustes/equipo), así que
 * el botón Atrás del navegador y del celular funciona, se puede recargar y se pueden compartir enlaces.
 * Lo que no cabe en la dirección (un activo ya elegido para reservar, el modo del escáner) viaja en el
 * estado del historial y se pierde al recargar, sin romper nada.
 *
 * Se respetan las entradas antiguas: /?escanear (acceso directo de la app instalada) y /?pago=… (regreso
 * de Wompi y Stripe, que construye la API en billing.ts).
 */

export const SETTINGS_SECTIONS = ['organizacion', 'equipo', 'plan', 'integraciones', 'seguridad', 'privacidad'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Route =
  | { page: 'panel' }
  | { page: 'operaciones' }
  | { page: 'escanear'; preset?: ScanPreset }
  | { page: 'reservas'; asset?: Picked }
  | { page: 'activos'; id?: string; warranty?: WarrantyFilter }
  | { page: 'personas'; id?: string }
  | { page: 'prestamos'; id?: string }
  | { page: 'incidencias'; id?: string }
  | { page: 'solicitudes' }
  | { page: 'sedes' }
  | { page: 'ubicacion' }
  | { page: 'informes' }
  | { page: 'asistente' }
  | { page: 'ajustes'; section?: SettingsSection };

export type Page = Route['page'];
/** Filtro de la lista de activos por garantía (/activos?garantia=por_vencer), al que lleva el panel. */
export type WarrantyFilter = 'por_vencer' | 'vencida';
const WARRANTY_FILTERS: WarrantyFilter[] = ['por_vencer', 'vencida'];

const SIMPLE: Page[] = ['panel', 'operaciones', 'escanear', 'reservas', 'solicitudes', 'sedes', 'ubicacion', 'informes', 'asistente'];
const WITH_ID: Page[] = ['activos', 'personas', 'prestamos', 'incidencias'];
const ID = /^[\w-]{1,64}$/;

/** De la dirección a la ruta. Lo desconocido (/, /entrar, /registro…) lleva al panel. */
export function parseRoute(pathname: string, search = ''): Route {
  const q = new URLSearchParams(search);
  if (q.has('pago')) return { page: 'ajustes', section: 'plan' };
  if (q.has('escanear')) return { page: 'escanear' };
  const [first, second] = pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const page = first as Page | undefined;
  if (!page) return { page: 'panel' };
  if (WITH_ID.includes(page)) {
    const w = q.get('garantia') as WarrantyFilter | null;
    if (page === 'activos' && !second && w && WARRANTY_FILTERS.includes(w)) return { page, warranty: w };
    return second && ID.test(second) ? ({ page, id: second } as Route) : ({ page } as Route);
  }
  if (page === 'ajustes') {
    return (SETTINGS_SECTIONS as readonly string[]).includes(second ?? '') ? { page, section: second as SettingsSection } : { page };
  }
  if (SIMPLE.includes(page)) return { page } as Route;
  return { page: 'panel' };
}

/** De la ruta a la dirección. */
export function routePath(r: Route): string {
  if ('id' in r && r.id) return `/${r.page}/${encodeURIComponent(r.id)}`;
  if (r.page === 'ajustes' && r.section) return `/ajustes/${r.section}`;
  if (r.page === 'activos' && r.warranty) return `/activos?garantia=${r.warranty}`;
  return `/${r.page}`;
}

/** Igualdad por dirección: dos rutas con la misma dirección son la misma pantalla. */
export const samePath = (a: Route, b: Route) => routePath(a) === routePath(b);
