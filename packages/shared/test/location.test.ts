import { describe, expect, it } from 'vitest';
import { distanceM, isOutside } from '../src/location';

const sede = { lat: 4.6097, lng: -74.0817, radiusM: 200 };
describe('zonas', () => {
  it('mide distancias', () => {
    expect(distanceM(sede, { lat: 4.6187, lng: -74.0817 })).toBeGreaterThan(990);
    expect(distanceM(sede, { lat: 4.6187, lng: -74.0817 })).toBeLessThan(1010);
  });
  it('sin zonas no opina; dentro de cualquiera está bien; en el borde dudoso espera', () => {
    const lejos = { lat: 4.6187, lng: -74.0817 };
    expect(isOutside(lejos, [])).toBeNull();
    expect(isOutside(sede, [sede])).toBe(false);
    expect(isOutside(lejos, [sede])).toBe(true);
    expect(isOutside(lejos, [sede, { ...lejos, radiusM: 50 }])).toBe(false);
    expect(isOutside({ ...lejos, accuracy: 900 }, [sede])).toBeNull();
  });
});
