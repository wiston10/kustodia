import { describe, expect, it } from 'vitest';
import { defaultIncidentSeverity, incidentCode, incidentDueAt, isIncidentLate, minimumPlanFor } from '../src';

describe('incidencias', () => {
  const at = new Date('2026-12-22T10:00:00Z');

  it('la gravedad sugerida pesa más para pérdidas y robos', () => {
    expect(defaultIncidentSeverity('perdida')).toBe('alta');
    expect(defaultIncidentSeverity('robo')).toBe('alta');
    expect(defaultIncidentSeverity('dano')).toBe('media');
    expect(defaultIncidentSeverity('falla')).toBe('media');
    expect(defaultIncidentSeverity('otro')).toBe('baja');
  });

  it('la fecha límite sale de la gravedad: 2, 7 y 15 días', () => {
    expect(incidentDueAt('alta', at).toISOString()).toBe('2026-12-24T10:00:00.000Z');
    expect(incidentDueAt('media', at).toISOString()).toBe('2026-12-29T10:00:00.000Z');
    expect(incidentDueAt('baja', at).toISOString()).toBe('2027-01-06T10:00:00.000Z');
  });

  it('solo una abierta que pasó su fecha está vencida', () => {
    const dueAt = '2026-12-22T09:00:00Z';
    expect(isIncidentLate({ status: 'abierta', dueAt }, at)).toBe(true);
    expect(isIncidentLate({ status: 'en_curso', dueAt }, at)).toBe(true);
    expect(isIncidentLate({ status: 'resuelta', dueAt }, at)).toBe(false);
    expect(isIncidentLate({ status: 'abierta', dueAt: '2026-12-23T00:00:00Z' }, at)).toBe(false);
  });

  it('código legible y sección desde el plan Básico', () => {
    expect(incidentCode(12)).toBe('INC-12');
    expect(minimumPlanFor('incidencias')).toBe('basico');
  });
});
