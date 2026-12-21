import { CORE_SECTIONS, FEATURE_LABEL, PLAN_ENTITLEMENTS, PLAN_LABEL, PLAN_ORDER, type Plan } from '@kustodia/shared';

/**
 * Qué trae cada plan, sacado de la matriz comercial (packages/shared/src/entitlements.ts), para que la página
 * nunca prometa algo distinto de lo que la API abre: límites, lo que suma sobre el plan anterior y mejoras.
 */
const limitText = (n: number | null, one: string, many: string) => (n === null ? `${many[0]!.toUpperCase()}${many.slice(1)} sin límite` : `${n.toLocaleString('es-CO')} ${n === 1 ? one : many}`);
export function planIncludes(plan: Plan) {
  const e = PLAN_ENTITLEMENTS[plan];
  const prev = PLAN_ORDER[PLAN_ORDER.indexOf(plan) - 1];
  const before = prev ? PLAN_ENTITLEMENTS[prev].enabledFeatures : [];
  const opens = prev ? e.enabledFeatures.filter((f) => !before.includes(f)).map((f) => FEATURE_LABEL[f]) : CORE_SECTIONS;
  const limits = [limitText(e.userLimit, 'usuario', 'usuarios'), limitText(e.siteLimit, 'sede', 'sedes')];
  if (e.usageLimits.assistantQuestionsPerDay) limits.push(`${e.usageLimits.assistantQuestionsPerDay.toLocaleString('es-CO')} preguntas al día al asistente`);
  if (e.supportLevel === 'prioritario') limits.push('Soporte prioritario');
  return { heading: prev ? `Todo lo de ${PLAN_LABEL[prev]}, más:` : 'Incluye:', opens, limits };
}
