import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, SECTOR_TEMPLATES, isOverdue, lateBlockDays, parseScan, suggestAssetCode } from '../src';

describe('parseScan', () => {
  it('distingue activos y prestatarios por prefijo', () => {
    expect(parseScan('A:PORT-0001')).toEqual({ kind: 'activo', code: 'PORT-0001' });
    expect(parseScan('p: 1020304050')).toEqual({ kind: 'prestatario', code: '1020304050' });
  });
  it('acepta texto sin prefijo y rechaza vacíos', () => {
    expect(parseScan(' 1020304050 ')).toEqual({ kind: 'desconocido', code: '1020304050' });
    expect(parseScan('')).toBeNull();
    expect(parseScan('A:   ')).toBeNull();
  });
});

describe('lateBlockDays', () => {
  const due = new Date('2026-12-16T12:00:00Z');
  it('no bloquea dentro de la gracia', () => {
    expect(lateBlockDays(due, new Date('2026-12-16T12:10:00Z'), DEFAULT_POLICY)).toBe(0);
  });
  it('cuenta cada día o fracción de retraso', () => {
    expect(lateBlockDays(due, new Date('2026-12-16T13:00:00Z'), DEFAULT_POLICY)).toBe(1);
    expect(lateBlockDays(due, new Date('2026-12-18T13:00:00Z'), DEFAULT_POLICY)).toBe(3);
  });
  it('respeta el tope y la opción de no bloquear', () => {
    expect(lateBlockDays(due, new Date('2027-06-01T00:00:00Z'), DEFAULT_POLICY)).toBe(30);
    expect(lateBlockDays(due, new Date('2026-12-20T00:00:00Z'), { ...DEFAULT_POLICY, autoBlockOnLate: false })).toBe(0);
  });
});

describe('otros', () => {
  it('isOverdue', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(isOverdue('2026-12-16T11:00:00Z', null, now)).toBe(true);
    expect(isOverdue('2026-12-16T11:00:00Z', '2026-12-16T11:30:00Z', now)).toBe(false);
  });
  it('genera códigos de activo legibles', () => {
    expect(suggestAssetCode('Portátiles', 7)).toBe('PORT-0007');
    expect(suggestAssetCode('123', 1)).toBe('ACT-0001');
  });
  it('todas las plantillas traen categorías', () => {
    for (const t of Object.values(SECTOR_TEMPLATES)) expect(t.categories.length).toBeGreaterThan(0);
  });
});
