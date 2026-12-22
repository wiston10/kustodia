/**
 * Cosas fuera de lo normal que el asistente señala sin IA: reglas fijas sobre los datos de la organización.
 * Cada regla dice qué mira y desde cuándo avisa, para que nadie tenga que adivinar por qué apareció algo.
 */

export const ANOMALY_KINDS = ['incidencias_repetidas', 'vencidos_acumulados', 'vencido_hace_mucho', 'caida_a_tiempo', 'pico_de_prestamos', 'costo_mantenimiento'] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

/** Umbrales de cada regla. */
export const ANOMALY_RULES = {
  incidencias_repetidas: { min: 3, days: 90 },
  vencidos_acumulados: { min: 3 },
  vencido_hace_mucho: { days: 30 },
  caida_a_tiempo: { recentDays: 30, previousDays: 60, minLoans: 5, points: 20 },
  pico_de_prestamos: { hours: 24, baselineDays: 30, min: 10, times: 3 },
  costo_mantenimiento: { recentDays: 30, previousMonths: 5, times: 2 },
} as const;

export const ANOMALY_RULE_TEXT: Record<AnomalyKind, string> = {
  incidencias_repetidas: `Un activo con ${ANOMALY_RULES.incidencias_repetidas.min} o más incidencias en ${ANOMALY_RULES.incidencias_repetidas.days} días.`,
  vencidos_acumulados: `Una persona con ${ANOMALY_RULES.vencidos_acumulados.min} o más préstamos vencidos a la vez.`,
  vencido_hace_mucho: `Préstamos vencidos hace más de ${ANOMALY_RULES.vencido_hace_mucho.days} días (pueden estar perdidos).`,
  caida_a_tiempo: `Una sede cuyas devoluciones a tiempo de los últimos ${ANOMALY_RULES.caida_a_tiempo.recentDays} días bajaron ${ANOMALY_RULES.caida_a_tiempo.points} puntos o más frente a los ${ANOMALY_RULES.caida_a_tiempo.previousDays} días anteriores (con al menos ${ANOMALY_RULES.caida_a_tiempo.minLoans} préstamos en cada periodo).`,
  pico_de_prestamos: `${ANOMALY_RULES.pico_de_prestamos.min} o más préstamos en ${ANOMALY_RULES.pico_de_prestamos.hours} horas y al menos ${ANOMALY_RULES.pico_de_prestamos.times} veces el promedio diario del último mes.`,
  costo_mantenimiento: `El costo de mantenimiento de los últimos ${ANOMALY_RULES.costo_mantenimiento.recentDays} días es ${ANOMALY_RULES.costo_mantenimiento.times} veces o más el promedio mensual de los ${ANOMALY_RULES.costo_mantenimiento.previousMonths} meses anteriores.`,
};

export type AnomalySeverity = 'alta' | 'media';

/** A qué pantalla lleva. */
export type AnomalyLink = { page: 'activos'; id: string } | { page: 'personas'; id: string } | { page: 'prestamos' } | { page: 'informes' };

export interface Anomaly {
  kind: AnomalyKind;
  severity: AnomalySeverity;
  title: string;
  detail: string;
  link: AnomalyLink;
}

/** Puntos porcentuales que bajó una proporción (0 a 1). */
export const dropPoints = (before: number, now: number) => Math.round((before - now) * 100);

/** ¿Es un pico? Pocos préstamos nunca lo son, y sin historia basta con pasar el mínimo. */
export const isSpike = (recent: number, dailyAverage: number) =>
  recent >= ANOMALY_RULES.pico_de_prestamos.min && recent >= ANOMALY_RULES.pico_de_prestamos.times * dailyAverage;

/** Más graves primero. */
export const sortAnomalies = (list: Anomaly[]) => [...list].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'alta' ? -1 : 1));
