import type { AssetEvent } from '@kustodia/shared';

/** Un tramo de custodia: quién tuvo el activo, desde cuándo y hasta cuándo (null = todavía lo tiene). */
export interface CustodySpan {
  borrowerName: string | null;
  loanId: string | null;
  from: string;
  to: string | null;
}

export interface CustodySummary {
  spans: CustodySpan[];
  loans: number;
  /** Días en total en manos de alguien (los préstamos abiertos cuentan hasta `now`). */
  daysOnLoan: number;
  maintenanceCount: number;
  incidentCount: number;
  transfers: number;
  firstAt: string | null;
}

const DAY_MS = 86_400_000;

/**
 * Cadena de custodia a partir del historial del activo (llega del más nuevo al más antiguo).
 * Solo usa lo que el historial ya registra; si el historial está recortado, el resumen lo está también.
 */
export function custodySummary(events: AssetEvent[], now = new Date()): CustodySummary {
  const asc = [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  const spans: CustodySpan[] = [];
  let open: CustodySpan | null = null;
  let maintenanceCount = 0;
  let incidentCount = 0;
  let transfers = 0;
  for (const e of asc) {
    if (e.type === 'PRESTADO') {
      open = { borrowerName: e.borrowerName ?? null, loanId: e.loanId ?? null, from: e.at, to: null };
      spans.push(open);
    } else if (e.type === 'DEVUELTO' && open) {
      open.to = e.at;
      open = null;
    } else if (e.type === 'MANTENIMIENTO_INICIO') maintenanceCount++;
    else if (e.type === 'INCIDENCIA_ABIERTA') incidentCount++;
    else if (e.type === 'TRASLADO_SALIDA') transfers++;
  }
  const daysOnLoan = spans.reduce((n, s) => n + (new Date(s.to ?? now).getTime() - new Date(s.from).getTime()) / DAY_MS, 0);
  return { spans: spans.reverse(), loans: spans.length, daysOnLoan: Math.round(daysOnLoan * 10) / 10, maintenanceCount, incidentCount, transfers, firstAt: asc[0]?.at ?? null };
}

/** «3 días», «5 h», «20 min». */
export function duration(fromIso: string, toIso: string | null, now = new Date()): string {
  const ms = Math.max(0, new Date(toIso ?? now).getTime() - new Date(fromIso).getTime());
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} días`;
}
