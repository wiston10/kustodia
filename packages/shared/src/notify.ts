export type NotifyChannel = 'email' | 'whatsapp';

export interface NotifySettings {
  email: boolean;
  whatsapp: boolean;
  /** Horas de anticipación del recordatorio. En préstamos cortos se avisa a la mitad del tiempo. */
  hoursBefore: number;
  /** Cada cuántos días se insiste mientras no devuelva. */
  overdueEveryDays: number;
  /** Máximo de avisos después de vencido; 0 = ninguno. */
  maxOverdue: number;
}

export const DEFAULT_NOTIFY: NotifySettings = { email: false, whatsapp: false, hoursBefore: 24, overdueEveryDays: 2, maxOverdue: 3 };

export const resolveNotify = (p: Partial<NotifySettings> | null | undefined): NotifySettings => ({ ...DEFAULT_NOTIFY, ...(p ?? {}) });

const HOUR = 3_600_000;

/** Qué aviso toca ahora para un préstamo abierto: recordatorio, insistencia n-ésima o nada. */
export function dueNotice(
  loan: { checkedOutAt: Date; dueAt: Date },
  s: NotifySettings,
  graceMinutes: number,
  now: Date
): { kind: 'por_vencer' } | { kind: 'vencido'; seq: number } | null {
  const due = loan.dueAt.getTime();
  if (now.getTime() < due) {
    const lead = Math.min(s.hoursBefore * HOUR, (due - loan.checkedOutAt.getTime()) / 2);
    return now.getTime() >= due - lead ? { kind: 'por_vencer' } : null;
  }
  const late = now.getTime() - due - graceMinutes * 60_000;
  if (late < 0) return null;
  const seq = Math.floor(late / (s.overdueEveryDays * 24 * HOUR)) + 1;
  return seq <= s.maxOverdue ? { kind: 'vencido', seq } : null;
}

/** Celular en formato internacional sin "+": 300 123 4567 → 573001234567. null si no parece un número. */
export function normalizePhone(raw: string | null | undefined, defaultCountry = '57'): string | null {
  const text = (raw ?? '').trim();
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('00')) digits = digits.slice(2);
  else if (!text.startsWith('+') && digits.length <= 10) digits = defaultCountry + digits.replace(/^0+/, '');
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export interface NotificationLog {
  id: number;
  kind: 'por_vencer' | 'vencido' | 'plan' | 'prueba';
  channel: NotifyChannel;
  recipient: string;
  subject: string;
  status: 'pendiente' | 'enviado' | 'simulado' | 'fallido' | 'cancelado';
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}
