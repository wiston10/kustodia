import { describe, expect, it } from 'vitest';
import { assetLifecycle } from '../src/lifecycle';

const now = new Date('2026-12-21T15:00:00Z');

describe('ciclo de vida del activo', () => {
  it('deprecia en línea recta hasta el valor residual y no baja de él', () => {
    const half = assetLifecycle({ value: 1_200_000, residualValue: 200_000, purchasedOn: '2025-12-21', usefulLifeMonths: 24 }, now);
    expect(half.lifeEndsOn).toBe('2027-12-21');
    expect(half.lifeUsed).toBeCloseTo(0.5, 2);
    expect(half.bookValue).toBeGreaterThan(699_000);
    expect(half.bookValue).toBeLessThan(701_000);
    expect(assetLifecycle({ value: 1_200_000, residualValue: 200_000, purchasedOn: '2020-01-01', usefulLifeMonths: 24 }, now).bookValue).toBe(200_000);
    // Comprado en el futuro (fecha mal digitada): no se deprecia por debajo de cero ni sube
    expect(assetLifecycle({ value: 100, purchasedOn: '2027-06-01', usefulLifeMonths: 12 }, now).bookValue).toBe(100);
  });

  it('sin vida útil o sin fecha no inventa un valor en libros', () => {
    expect(assetLifecycle({ value: 500, purchasedOn: '2025-01-01' }, now)).toMatchObject({ bookValue: null, lifeEndsOn: null, totalCost: 500 });
    expect(assetLifecycle({}, now)).toMatchObject({ bookValue: null, warranty: null, totalCost: null, maintenanceCost: 0 });
  });

  it('la garantía se marca por vencer 30 días antes y vencida después', () => {
    expect(assetLifecycle({ warrantyUntil: '2027-03-01' }, now)).toMatchObject({ warranty: 'vigente' });
    expect(assetLifecycle({ warrantyUntil: '2027-01-20' }, now)).toMatchObject({ warranty: 'por_vencer', warrantyDaysLeft: 30 });
    expect(assetLifecycle({ warrantyUntil: '2026-12-21' }, now)).toMatchObject({ warranty: 'por_vencer', warrantyDaysLeft: 0 });
    expect(assetLifecycle({ warrantyUntil: '2026-12-20' }, now)).toMatchObject({ warranty: 'vencida', warrantyDaysLeft: -1 });
  });

  it('suma el mantenimiento al costo total', () => {
    expect(assetLifecycle({ value: 1000 }, now, 250.5)).toMatchObject({ maintenanceCost: 250.5, totalCost: 1250.5 });
  });
});
