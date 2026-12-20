import { describe, expect, it } from 'vitest';
import { calendarItems, itemsOn, monthDays, toLocalInput } from '../src/lib/calendar';

describe('calendario', () => {
  it('arma semanas completas de lunes a domingo', () => {
    const d = monthDays(2026, 11); // diciembre de 2026 empieza martes
    expect(d[0].getDay()).toBe(1);
    expect(d).toHaveLength(35);
    expect(toLocalInput(d[0])).toBe('2026-11-30T00:00');
    expect(monthDays(2027, 1)).toHaveLength(28); // febrero de 2027 cabe justo
  });

  it('ubica cada cosa en todos los días que ocupa y omite reservas cumplidas', () => {
    const iso = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const items = calendarItems(
      {
        reservations: [
          { id: 'r1', assetId: 'a', borrowerId: 'b', startsAt: iso(10, 22), endsAt: iso(12, 0), status: 'activa' },
          { id: 'r2', assetId: 'a', borrowerId: 'b', startsAt: iso(10, 8), endsAt: iso(10, 9), status: 'cumplida' },
        ],
        loans: [{ id: 'l1', assetId: 'x', checkedOutAt: iso(9, 8), dueAt: iso(10, 8), returnedAt: null, isOverdue: true } as any],
      },
      new Date(2026, 11, 11, 12)
    );
    const ids = (d: number) => itemsOn(items, new Date(2026, 11, d)).map((i) => i.id);
    expect(ids(9)).toEqual(['l1']);
    expect(ids(10)).toEqual(['l1', 'r1']);
    expect(ids(11)).toEqual(['l1', 'r1']);
    expect(ids(12)).toEqual([]); // termina a medianoche: ese día ya está libre
  });
});
