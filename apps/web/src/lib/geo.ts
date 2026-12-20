import type { GeoPoint } from '@kustodia/shared';

/** Ubicación de este equipo, o null si no hay permiso, señal o tarda más de la cuenta. */
export const here = (timeout = 6_000): Promise<GeoPoint | null> =>
  new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 60_000 }
    );
  });
