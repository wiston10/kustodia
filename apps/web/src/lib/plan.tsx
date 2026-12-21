import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { type Feature, type OrganizationEntitlements, type Plan } from '@kustodia/shared';
import { api } from './api';
import type { Route } from './router';

/**
 * Lo que incluye el plan de la organización, tal como lo responde GET /entitlements (con las excepciones).
 * La web solo lo usa para mostrar candados y no llamar secciones cerradas: la API es la que decide.
 */
interface PlanState {
  plan: Plan | null;
  data: OrganizationEntitlements | null;
  /** Sin datos del plan (primera vez y sin internet) responde true: la API es la que decide. */
  has: (f: Feature) => boolean;
  reload: () => void;
}

const PlanContext = createContext<PlanState>({ plan: null, data: null, has: () => true, reload: () => {} });

/** `version` cambia cuando cambia la sesión (entrar, pagar, cambiar de organización): se vuelve a preguntar. */
export function PlanProvider({ version, orgId, children }: { version: unknown; orgId: string; children: ReactNode }) {
  const key = `kustodia.plan.${orgId}`;
  // La última respuesta queda guardada para abrir sin internet con los mismos candados
  const [data, setData] = useState<OrganizationEntitlements | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  });
  const [settled, setSettled] = useState(data !== null);
  const reload = useCallback(() => {
    api<OrganizationEntitlements>('/entitlements')
      .then((d) => {
        setData(d);
        localStorage.setItem(key, JSON.stringify(d));
      })
      .catch(() => {})
      .finally(() => setSettled(true));
  }, [key]);
  useEffect(() => {
    if (version) reload();
  }, [version, reload]);
  // Sin respuesta y sin copia (sin internet la primera vez) no se cierra nada: si algo no está incluido, la API lo dirá.
  const has = useCallback((f: Feature) => (data ? data.entitlements.enabledFeatures.includes(f) : true), [data]);
  // Hasta saber el plan no se pinta la app: así ninguna pantalla pide una sección cerrada
  if (!settled) return <div className="p-8 text-center text-ink-subtle">Cargando…</div>;
  return <PlanContext.Provider value={{ plan: data?.plan ?? null, data, has, reload }}>{children}</PlanContext.Provider>;
}

export const usePlan = () => useContext(PlanContext);

/** Para ir a «Plan y facturación» desde cualquier pieza, aunque no reciba `go`. App registra su navegación. */
let navigate: (r: Route) => void = (r) => {
  location.assign(r.page === 'ajustes' ? '/ajustes/plan' : '/');
};
export const setPlanNavigator = (fn: (r: Route) => void) => (navigate = fn);
export const goToPlans = () => navigate({ page: 'ajustes', section: 'plan' });
