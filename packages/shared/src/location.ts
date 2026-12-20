export interface GeoPoint {
  lat: number;
  lng: number;
  /** Margen de error en metros. */
  accuracy?: number | null;
}
export interface Zone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
}
export interface LocationSettings {
  /** Guardar dónde está el equipo del personal al entregar y recibir. */
  captureOnLoan: boolean;
  alertEmail: boolean;
  /** Días que se conservan las posiciones. */
  retentionDays: number;
}
export const resolveLocation = (l: Partial<LocationSettings> | null | undefined): LocationSettings => ({ captureOnLoan: false, alertEmail: true, retentionDays: 30, ...(l ?? {}) });

export type TrackerKind = 'gps' | 'bluetooth' | 'simulado';
export const TRACKER_LABEL: Record<TrackerKind, string> = { gps: 'GPS', bluetooth: 'Bluetooth', simulado: 'Simulado' };
export interface Tracker {
  id: string;
  assetId: string;
  assetName: string;
  assetCode: string;
  kind: TrackerKind;
  battery: number | null;
  lastSeenAt: string | null;
}
export interface AssetPosition extends GeoPoint {
  assetId: string;
  assetName: string;
  assetCode: string;
  holder: string | null;
  source: 'entrega' | 'devolucion' | 'rastreador' | 'simulado';
  outsideSince: string | null;
  at: string;
}

const rad = (d: number) => (d * Math.PI) / 180;
/** Distancia en metros sobre la superficie de la Tierra. */
export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * true si está fuera de todas las zonas, false si está dentro de alguna y null si no se puede asegurar:
 * sin zonas, o cuando el margen de error cruza el borde. Así un GPS impreciso no dispara avisos falsos.
 */
export function isOutside(p: GeoPoint, zones: Array<GeoPoint & { radiusM: number }>): boolean | null {
  if (!zones.length) return null;
  const d = zones.map((z) => distanceM(p, z) - z.radiusM);
  if (d.some((x) => x <= 0)) return false;
  return d.every((x) => x > (p.accuracy ?? 0)) ? true : null;
}
