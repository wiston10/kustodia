import type { ReactNode } from 'react';
import { Lock, Sparkles } from 'lucide-react';
import { FEATURE_DESCRIPTION, FEATURE_LABEL, PLAN_LABEL, minimumPlanFor, type Feature } from '@kustodia/shared';
import { goToPlans, usePlan } from '../lib/plan';
import { confirmDialog } from './Dialog';

/**
 * Secciones que el plan no incluye: se muestran con candado, explican qué hacen y ofrecen mejorar el plan.
 * Nunca una pantalla de error. Solo quien administra puede comprar; los demás ven a quién pedírselo.
 */

const upgradeLabel = (f: Feature) => {
  const p = minimumPlanFor(f);
  return p ? `Mejorar a ${PLAN_LABEL[p]}` : 'Ver planes';
};

function UpgradeAction({ feature, manage }: { feature: Feature; manage: boolean }) {
  if (!manage) return <p className="text-sm text-ink-muted">Pídele a quien administra la cuenta que mejore el plan.</p>;
  return (
    <button
      type="button"
      onClick={goToPlans}
      className="inline-flex items-center gap-2 rounded-control bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
    >
      <Sparkles size={16} aria-hidden /> {upgradeLabel(feature)}
    </button>
  );
}

/** Pantalla completa de una sección cerrada (se entra desde el menú con candado). */
export function LockedSection({ feature, title, manage, children }: { feature: Feature; title?: string; manage: boolean; children?: ReactNode }) {
  const p = minimumPlanFor(feature);
  return (
    <section className="mx-auto max-w-xl py-10 text-center" aria-labelledby="seccion-cerrada">
      <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-700">
        <Lock size={26} aria-hidden />
      </span>
      <h1 id="seccion-cerrada" className="text-2xl font-bold">
        {title ?? FEATURE_LABEL[feature]}
      </h1>
      <p className="mt-2 text-ink-muted">{FEATURE_DESCRIPTION[feature]}</p>
      {p && <p className="mt-1 text-sm text-ink-subtle">Incluido desde el plan {PLAN_LABEL[p]}.</p>}
      {children && <div className="mt-4 text-left text-sm text-ink-muted">{children}</div>}
      <div className="mt-6 flex justify-center">
        <UpgradeAction feature={feature} manage={manage} />
      </div>
    </section>
  );
}

/** Tarjeta compacta dentro de una página (por ejemplo, Mantenimiento en la ficha del activo). */
export function LockedCard({ feature, manage, title }: { feature: Feature; manage: boolean; title?: string }) {
  const p = minimumPlanFor(feature);
  return (
    <div className="flex flex-col gap-3 rounded-card border border-dashed border-line-strong bg-surface-muted p-4 sm:flex-row sm:items-center">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface text-ink-muted" aria-hidden>
        <Lock size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {title ?? FEATURE_LABEL[feature]} {p && <span className="text-sm font-normal text-ink-subtle">· plan {PLAN_LABEL[p]}</span>}
        </div>
        <p className="text-sm text-ink-muted">{FEATURE_DESCRIPTION[feature]}</p>
      </div>
      <div className="shrink-0">
        <UpgradeAction feature={feature} manage={manage} />
      </div>
    </div>
  );
}

/** Explica la sección y lleva a mejorar el plan. Para botones de acciones cerradas (Importar, Renovar…). */
export async function explainLocked(feature: Feature, manage: boolean) {
  const p = minimumPlanFor(feature);
  const text = `${FEATURE_DESCRIPTION[feature]}${p ? ` Está incluido desde el plan ${PLAN_LABEL[p]}.` : ''}`;
  if (!manage) {
    await confirmDialog({ title: `${FEATURE_LABEL[feature]} no está en tu plan`, description: `${text} Pídele a quien administra la cuenta que mejore el plan.`, confirmLabel: 'Entendido' });
    return;
  }
  if (await confirmDialog({ title: `${FEATURE_LABEL[feature]} no está en tu plan`, description: text, confirmLabel: upgradeLabel(feature), cancelLabel: 'Ahora no' })) goToPlans();
}

/** Botón de una acción que el plan no incluye: con candado, y al tocarlo explica en vez de fallar. */
export function LockedButton({ feature, manage, children, className = '' }: { feature: Feature; manage: boolean; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => explainLocked(feature, manage)}
      className={`inline-flex items-center justify-center gap-2 rounded-control border border-line px-4 py-2 text-sm font-medium text-ink-muted hover:bg-surface-muted ${className}`}
    >
      <Lock size={14} aria-hidden /> {children}
    </button>
  );
}

/** Muestra `children` si el plan incluye la sección; si no, la tarjeta con candado (o nada, con `hide`). */
export function Gate({ feature, manage, children, hide, title }: { feature: Feature; manage: boolean; children: ReactNode; hide?: boolean; title?: string }) {
  const { has } = usePlan();
  if (has(feature)) return <>{children}</>;
  return hide ? null : <LockedCard feature={feature} manage={manage} title={title} />;
}
