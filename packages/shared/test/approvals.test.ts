import { describe, expect, it } from 'vitest';
import { canDecideStep, matchApprovalRule, shouldEscalate, stepLabel } from '../src';

const rule = (o: Partial<Parameters<typeof matchApprovalRule>[0][number]> & { id: string }) => ({
  isActive: true, categoryId: null, minValue: null, appliesTo: ['prestamo', 'renovacion'] as ('prestamo' | 'renovacion' | 'dano')[], position: 1, ...o,
});

describe('aprobaciones multinivel', () => {
  it('se aplica la primera regla activa que coincide por tipo, categoría y valor', () => {
    const rules = [
      rule({ id: 'valor', position: 2, minValue: 1000 }),
      rule({ id: 'camaras', position: 1, categoryId: 'cam', minValue: 5000 }),
      rule({ id: 'pausada', position: 0, isActive: false }),
      rule({ id: 'renov', position: 3, appliesTo: ['renovacion'] }),
    ];
    expect(matchApprovalRule(rules, { kind: 'prestamo', categoryId: 'cam', value: 9000 })?.id).toBe('camaras');
    expect(matchApprovalRule(rules, { kind: 'prestamo', categoryId: 'cam', value: 2000 })?.id).toBe('valor');
    expect(matchApprovalRule(rules, { kind: 'prestamo', categoryId: 'otra', value: null })).toBeNull();
    expect(matchApprovalRule(rules, { kind: 'renovacion', categoryId: null, value: null })?.id).toBe('renov');
  });

  it('cada nivel lo responde su rol o su persona; el dueño, cualquiera', () => {
    const ana = { id: 'ana', role: 'operador' as const };
    expect(canDecideStep({ userId: 'ana' }, ana)).toBe(true);
    expect(canDecideStep({ userId: 'otro' }, ana)).toBe(false);
    expect(canDecideStep({ role: 'admin' }, ana)).toBe(false);
    expect(canDecideStep({ role: 'admin' }, { id: 'x', role: 'admin' })).toBe(true);
    expect(canDecideStep({ role: 'owner' }, { id: 'x', role: 'admin' })).toBe(false);
    expect(canDecideStep({ userId: 'ana' }, { id: 'd', role: 'owner' })).toBe(true);
    // Sin niveles: quien administra
    expect(canDecideStep(undefined, { id: 'x', role: 'admin' })).toBe(true);
    expect(canDecideStep(undefined, ana)).toBe(false);
  });

  it('escala cuando el nivel espera las horas indicadas', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    expect(shouldEscalate('2026-12-22T06:00:00Z', 4, now)).toBe(true);
    expect(shouldEscalate('2026-12-22T07:00:00Z', 4, now)).toBe(false);
    expect(shouldEscalate('2026-12-22T00:00:00Z', null, now)).toBe(false);
    expect(stepLabel({ role: 'owner' })).toBe('El dueño');
    expect(stepLabel({ userId: 'u', name: 'Bruno' })).toBe('Bruno');
  });
});
