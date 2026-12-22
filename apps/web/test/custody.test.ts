import { describe, expect, it } from 'vitest';
import type { AssetEvent } from '@kustodia/shared';
import { custodySummary, duration } from '../src/lib/custody';

const ev = (id: number, type: AssetEvent['type'], at: string, borrowerName?: string, loanId?: string): AssetEvent => ({ id, type, at, borrowerName, loanId, data: {} });

describe('cadena de custodia', () => {
  // El historial llega del más nuevo al más antiguo
  const history = [
    ev(6, 'PRESTADO', '2026-12-10T08:00:00.000Z', 'Carla', 'l3'),
    ev(5, 'TRASLADO_SALIDA', '2026-12-08T08:00:00.000Z'),
    ev(4, 'MANTENIMIENTO_INICIO', '2026-12-06T08:00:00.000Z'),
    ev(3, 'DEVUELTO', '2026-12-04T08:00:00.000Z', 'Ana', 'l1'),
    ev(2, 'PRESTADO', '2026-12-02T08:00:00.000Z', 'Ana', 'l1'),
    ev(1, 'CREADO', '2026-12-01T08:00:00.000Z'),
  ];

  it('arma los tramos, del más reciente al más antiguo, con el préstamo abierto sin fin', () => {
    const s = custodySummary(history, new Date('2026-12-11T08:00:00.000Z'));
    expect(s.spans).toEqual([
      { borrowerName: 'Carla', loanId: 'l3', from: '2026-12-10T08:00:00.000Z', to: null },
      { borrowerName: 'Ana', loanId: 'l1', from: '2026-12-02T08:00:00.000Z', to: '2026-12-04T08:00:00.000Z' },
    ]);
    expect(s).toMatchObject({ loans: 2, daysOnLoan: 3, maintenanceCount: 1, transfers: 1, firstAt: '2026-12-01T08:00:00.000Z' });
  });

  it('sin historial no inventa nada', () => {
    expect(custodySummary([])).toEqual({ spans: [], loans: 0, daysOnLoan: 0, maintenanceCount: 0, incidentCount: 0, transfers: 0, firstAt: null });
  });

  it('duraciones legibles', () => {
    expect(duration('2026-12-01T08:00:00Z', '2026-12-01T08:20:00Z')).toBe('20 min');
    expect(duration('2026-12-01T08:00:00Z', '2026-12-01T13:00:00Z')).toBe('5 h');
    expect(duration('2026-12-01T08:00:00Z', '2026-12-04T08:00:00Z')).toBe('3 días');
  });
});
