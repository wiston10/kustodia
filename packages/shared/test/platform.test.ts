import { describe, expect, it } from 'vitest';
import { brandShades, colorProblem, contrastOnWhite } from '../src/branding';
import { addBusinessDays } from '../src/privacy';

describe('marca', () => {
  it('rechaza colores ilegibles y saca los tonos del elegido', () => {
    expect(contrastOnWhite('#000000')).toBeCloseTo(21, 1);
    expect(colorProblem('#0f766e')).toBeNull();
    expect(colorProblem('#ffd400')).toMatch(/claro/);
    expect(colorProblem('red')).toMatch(/forma/);
    expect(brandShades('#1D4ED8')['700']).toBe('#1d4ed8');
    expect(contrastOnWhite(brandShades('#1d4ed8')['800'])).toBeGreaterThan(contrastOnWhite('#1d4ed8'));
  });
});
describe('días hábiles', () => {
  it('salta fines de semana', () => {
    expect(addBusinessDays('2026-12-18', 1)).toBe('2026-12-21'); // viernes a lunes
    expect(addBusinessDays('2026-12-19', 10)).toBe('2027-01-01');
  });
});
