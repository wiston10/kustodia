import { describe, expect, it } from 'vitest';
import { applyOverrides, FEATURES, getPlanEntitlements, minimumPlanFor, PLAN_ASSET_LIMITS, PLAN_ENTITLEMENTS, PLAN_ORDER } from '../src';

describe('entitlements', () => {
  it('matriz aprobada: cada plan abre lo del anterior y suma lo suyo', () => {
    expect(PLAN_ASSET_LIMITS).toEqual({ gratis: 50, basico: 500, pro: 5000, empresarial: 100000 });
    expect(PLAN_ENTITLEMENTS.gratis.enabledFeatures).toEqual([]);
    expect(PLAN_ENTITLEMENTS.empresarial.enabledFeatures).toEqual(expect.arrayContaining([...FEATURES]));
    for (let i = 1; i < PLAN_ORDER.length; i++) {
      expect(PLAN_ENTITLEMENTS[PLAN_ORDER[i]].enabledFeatures).toEqual(expect.arrayContaining(PLAN_ENTITLEMENTS[PLAN_ORDER[i - 1]].enabledFeatures));
    }
    expect(minimumPlanFor('reservas')).toBe('basico');
    expect(minimumPlanFor('habeas_data')).toBe('basico');
    expect(minimumPlanFor('asistente')).toBe('pro');
    expect(minimumPlanFor('fotos_firmas')).toBe('pro');
    expect(minimumPlanFor('lockers')).toBe('empresarial');
    expect(minimumPlanFor('marca_blanca')).toBe('empresarial');
  });

  it('límites de usuarios, sedes y asistente por plan', () => {
    const pick = (p: keyof typeof PLAN_ENTITLEMENTS) => [PLAN_ENTITLEMENTS[p].userLimit, PLAN_ENTITLEMENTS[p].siteLimit, PLAN_ENTITLEMENTS[p].usageLimits.assistantQuestionsPerDay];
    expect(pick('gratis')).toEqual([2, 1, null]);
    expect(pick('basico')).toEqual([10, 3, null]);
    expect(pick('pro')).toEqual([50, null, 100]);
    expect(pick('empresarial')).toEqual([null, null, 1000]);
  });

  it('los límites crecen con el plan', () => {
    const limits = PLAN_ORDER.map((p) => PLAN_ENTITLEMENTS[p].assetLimit);
    expect([...limits].sort((a, b) => a - b)).toEqual(limits);
  });

  it('aplica excepciones sin tocar la definición del plan', () => {
    const e = applyOverrides(getPlanEntitlements('empresarial'), [
      { kind: 'asset_limit', key: '', value: 120 },
      { kind: 'user_limit', key: '', value: 5 },
      { kind: 'feature', key: 'lockers', value: false },
      { kind: 'feature', key: 'inventada', value: true },
      { kind: 'usage_limit', key: 'assistantQuestionsPerDay', value: 10 },
    ]);
    expect(e).toMatchObject({ assetLimit: 120, userLimit: 5, usageLimits: { assistantQuestionsPerDay: 10 } });
    expect(e.enabledFeatures).not.toContain('lockers');
    expect(e.enabledFeatures).not.toContain('inventada');
    expect(PLAN_ENTITLEMENTS.empresarial.assetLimit).toBe(100000);
    expect(PLAN_ENTITLEMENTS.empresarial.enabledFeatures).toContain('lockers');
    // Piloto: abrirle una sección a una organización gratis
    expect(applyOverrides(getPlanEntitlements('gratis'), [{ kind: 'feature', key: 'lockers', value: true }]).enabledFeatures).toEqual(['lockers']);
  });
});
