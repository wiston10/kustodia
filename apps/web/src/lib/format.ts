import type { AssetStatus, Condition } from '@kustodia/shared';

const dtf = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso?: string | null) => (iso ? (iso.startsWith('9999') ? 'Indefinido' : dtf.format(new Date(iso))) : '—');

export function relative(iso: string, now = new Date()): string {
  const diff = new Date(iso).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const h = Math.round(abs / 3_600_000);
  const txt = h < 1 ? `${Math.max(1, Math.round(abs / 60_000))} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} días`;
  return diff >= 0 ? `en ${txt}` : `hace ${txt}`;
}

export const STATUS_LABEL: Record<AssetStatus, string> = {
  disponible: 'Disponible',
  prestado: 'Prestado',
  mantenimiento: 'Mantenimiento',
  baja: 'De baja',
};
export const STATUS_COLOR: Record<AssetStatus, string> = {
  disponible: 'bg-emerald-100 text-emerald-800',
  prestado: 'bg-sky-100 text-sky-800',
  mantenimiento: 'bg-amber-100 text-amber-800',
  baja: 'bg-slate-200 text-slate-600',
};
export const CONDITION_LABEL: Record<Condition, string> = { bueno: 'Bueno', regular: 'Regular', danado: 'Dañado' };
