export type RiskLevel = 'bajo' | 'medio' | 'alto';
export const RISK_LABEL: Record<RiskLevel, string> = { bajo: 'Riesgo bajo', medio: 'Riesgo medio', alto: 'Riesgo alto' };

export interface BorrowerHistory {
  /** Préstamos del último año que ya terminaron o ya vencieron. */
  loans: number;
  late: number;
  overdueNow: number;
  /** Activos que se dieron de baja por pérdida o robo estando a su cargo. */
  losses: number;
}
export interface Risk {
  level: RiskLevel;
  /** Probabilidad estimada de devolver tarde, de 0 a 1. */
  late: number;
  reasons: string[];
}
export interface LoanRisk extends Risk {
  loanId: string;
  assetName: string;
  assetCode: string;
  borrowerId: string;
  borrowerName: string;
  dueAt: string;
  isOverdue: boolean;
  /** Vencido hace mucho o a cargo de alguien que ya perdió algo: puede no volver. */
  mayBeLost: boolean;
  value: number | null;
}
export interface PurchaseHint {
  category: string;
  units: number;
  /** Unidades en uso en los días más cargados (percentil 90 de los días con préstamos). */
  peak: number;
  occupancy: number;
  fullDays: number;
  rejected: number;
  /** Cuántas comprar; 0 si alcanzan. */
  buy: number;
  estimatedCost: number | null;
}
export interface Insights {
  orgLateRate: number;
  loans: LoanRisk[];
  purchases: { days: number; items: PurchaseHint[] };
}

const PRIOR = 4;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Estima la probabilidad de devolución tarde con el historial propio. Con pocos préstamos pesa más el
 * promedio de la organización, para no señalar a nadie por un solo retraso. Es una ayuda, no un bloqueo.
 */
export function lateRisk(h: BorrowerHistory, orgRate: number): Risk {
  let late = (h.late + PRIOR * orgRate) / (h.loans + PRIOR);
  const reasons: string[] = [];
  if (h.late) reasons.push(`Devolvió tarde ${h.late} de sus últimos ${plural(h.loans, 'préstamo', 'préstamos')}`);
  if (h.overdueNow) {
    late = 1 - (1 - late) * 0.6 ** h.overdueNow;
    reasons.push(`Tiene ${plural(h.overdueNow, 'préstamo vencido', 'préstamos vencidos')} ahora`);
  }
  if (h.losses) {
    late = 1 - (1 - late) * 0.7 ** h.losses;
    reasons.push(`${plural(h.losses, 'activo se perdió', 'activos se perdieron')} estando a su cargo`);
  }
  if (!reasons.length) reasons.push(h.loans ? `Sin retrasos en ${plural(h.loans, 'préstamo', 'préstamos')}` : 'Todavía no tiene historial');
  // Sin nada propio en contra no se señala, por alto que sea el promedio general
  const own = h.late + h.overdueNow + h.losses > 0;
  return { level: own && late >= 0.5 ? 'alto' : own && late >= 0.3 ? 'medio' : 'bajo', late: Math.round(late * 100) / 100, reasons };
}

const TARGET = 0.8;
/** Con cuántas unidades más el pico de uso quedaría en 80 %. */
export function unitsToBuy(units: number, peak: number, rejected = 0): number {
  if (!units || (peak / units < 0.85 && rejected < 3)) return 0;
  return Math.max(1, Math.ceil(peak / TARGET - 1e-9) - units);
}
