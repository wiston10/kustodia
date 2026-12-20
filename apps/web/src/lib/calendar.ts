import type { Loan, Reservation } from '@kustodia/shared';

/** Días (a medianoche local) que se ven en el mes: semanas completas de lunes a domingo. */
export function monthDays(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const total = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: total }, (_, i) => new Date(year, month, 1 - offset + i));
}

export interface CalendarItem {
  id: string;
  kind: 'reserva' | 'prestamo';
  assetId: string;
  assetName: string;
  borrowerName: string;
  start: Date;
  end: Date;
  overdue: boolean;
  reservation?: Reservation;
}

export function calendarItems(data: { reservations: Reservation[]; loans: Loan[] }, now = new Date()): CalendarItem[] {
  return [
    // Una reserva cumplida ya aparece como préstamo
    ...data.reservations
      .filter((r) => r.status === 'activa')
      .map((r): CalendarItem => ({
        id: r.id, kind: 'reserva', assetId: r.assetId, assetName: r.assetName ?? '', borrowerName: r.borrowerName ?? '',
        start: new Date(r.startsAt), end: new Date(r.endsAt), overdue: false, reservation: r,
      })),
    ...data.loans.map((l): CalendarItem => {
      const due = new Date(l.dueAt);
      return {
        id: l.id, kind: 'prestamo', assetId: l.assetId, assetName: l.assetName, borrowerName: l.borrowerName,
        start: new Date(l.checkedOutAt), end: l.returnedAt ? new Date(l.returnedAt) : l.isOverdue ? now : due, overdue: l.isOverdue,
      };
    }),
  ].sort((a, b) => a.start.getTime() - b.start.getTime());
}

export function itemsOn(items: CalendarItem[], day: Date): CalendarItem[] {
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return items.filter((i) => i.start < next && i.end > day);
}

export const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Valor para <input type="datetime-local"> en hora local. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
