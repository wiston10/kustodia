import type { AssetStatus, Condition } from '@kustodia/shared';

const dtf = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso?: string | null) => (iso ? (iso.startsWith('9999') ? 'Indefinido' : dtf.format(new Date(iso))) : '—');

const df = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' });
export const fmtDay = (iso?: string | null) => (iso ? df.format(new Date(iso)) : '—');
const cop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
export const fmtCop = (n?: number | null) => (n === null || n === undefined ? '—' : cop.format(n));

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
  traslado: 'En traslado',
  baja: 'De baja',
};
export const STATUS_COLOR: Record<AssetStatus, string> = {
  disponible: 'bg-emerald-100 text-emerald-800',
  prestado: 'bg-sky-100 text-sky-800',
  mantenimiento: 'bg-amber-100 text-amber-800',
  traslado: 'bg-violet-100 text-violet-800',
  baja: 'bg-slate-200 text-slate-600',
};
export const CONDITION_LABEL: Record<Condition, string> = { bueno: 'Bueno', regular: 'Regular', danado: 'Dañado' };

const dateOnlyFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** Fecha sin hora (AAAA-MM-DD, como una garantía): se muestra igual en cualquier zona horaria. */
export const fmtDateOnly = (d?: string | null) => (d ? dateOnlyFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '—');
