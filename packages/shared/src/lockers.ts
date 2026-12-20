export interface LockerDoor {
  id: string;
  number: number;
  assetId: string | null;
  assetName: string | null;
  assetCode: string | null;
  /** true si el activo no está prestado. */
  full: boolean;
}
export interface Locker {
  id: string;
  name: string;
  siteId: string;
  siteName: string;
  driver: 'simulado' | 'http';
  url: string | null;
  doors: LockerDoor[];
}
export interface LockerOpening {
  id: string;
  lockerName: string;
  door: number;
  reason: 'prestamo' | 'devolucion' | 'manual';
  who: string | null;
  assetName: string | null;
  ok: boolean | null;
  error: string | null;
  at: string;
}
/** Lo que el kiosco le dice a la persona sobre la puerta. */
export interface DoorResult {
  locker: string;
  door: number;
  opened: boolean;
}
