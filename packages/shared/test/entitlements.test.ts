import { describe, expect, it } from 'vitest';
import { applyOverrides, FEATURES, getPlanEntitlements, minimumPlanFor, PLAN_ASSET_LIMITS, PLAN_ENTITLEMENTS, PLAN_ORDER } from '../src';

describe('entitlements', () => {
  it('modo compatibilidad: todos los planes con todas las secciones y los mismos límites de activos', () => {
    for (const plan of PLAN_ORDER) expect(PLAN_ENTITLEMENTS[plan].enabledFeatures).toEqual([...FEATURES]);
    expect(PLAN_ASSET_LIMITS).toEqual({ gratis: 50, basico: 500, pro: 5000, empresarial: 100000 });
    expect(minimumPlanFor('lockers')).toBe('gratis');
  });

  it('los límites crecen con el plan', () => {
    const limits = PLAN_ORDER.map((p) => PLAN_ENTITLEMENTS[p].assetLimit);
    expect([...limits].sort((a, b) => a - b)).toEqual(limits);
  });

  it('aplica excepciones sin tocar la definición del plan', () => {
    const e = applyOverrides(getPlanEntitlements('gratis'), [
      { kind: 'asset_limit', key: '', value: 120 },
      { kind: 'user_limit', key: '', value: 5 },
      { kind: 'feature', key: 'lockers', value: false },
      { kind: 'feature', key: 'inventada', value: true },
      { kind: 'usage_limit', key: 'assistantQuestionsPerDay', value: 10 },
    ]);
    expect(e).toMatchObject({ assetLimit: 120, userLimit: 5, usageLimits: { assistantQuestionsPerDay: 10 } });
    expect(e.enabledFeatures).not.toContain('lockers');
    expect(e.enabledFeatures).not.toContain('inventada');
    expect(PLAN_ENTITLEMENTS.gratis.assetLimit).toBe(50);
    expect(PLAN_ENTITLEMENTS.gratis.enabledFeatures).toContain('lockers');
  });
});
