import { describe, expect, it } from 'vitest';
import { lateRisk, unitsToBuy } from '../src/insights';

describe('riesgo de retraso', () => {
  const h = (o = {}) => ({ loans: 0, late: 0, overdueNow: 0, losses: 0, ...o });
  it('no señala a quien no tiene nada en contra, ni por un solo retraso entre muchos', () => {
    expect(lateRisk(h(), 0.9)).toMatchObject({ level: 'bajo', reasons: ['Todavía no tiene historial'] });
    expect(lateRisk(h({ loans: 20, late: 1 }), 0.1).level).toBe('bajo');
    expect(lateRisk(h({ loans: 1, late: 1 }), 0.1).level).toBe('bajo');
  });
  it('sube con los retrasos, lo vencido y las pérdidas, y explica por qué', () => {
    expect(lateRisk(h({ loans: 10, late: 8 }), 0.1).level).toBe('alto');
    const r = lateRisk(h({ loans: 5, late: 2, overdueNow: 1, losses: 1 }), 0.1);
    expect(r.level).toBe('alto');
    expect(r.reasons).toHaveLength(3);
  });
});

describe('sugerencia de compra', () => {
  it('sugiere solo cuando casi todo está ocupado o se rechaza gente', () => {
    expect(unitsToBuy(10, 5)).toBe(0);
    expect(unitsToBuy(10, 10)).toBe(3);
    expect(unitsToBuy(10, 8.5)).toBe(1);
    expect(unitsToBuy(10, 5, 3)).toBe(1);
    expect(unitsToBuy(0, 0)).toBe(0);
  });
});
