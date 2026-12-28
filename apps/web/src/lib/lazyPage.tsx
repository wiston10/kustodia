import { lazy, type ComponentType } from 'react';

const KEY = 'kustodia.recarga';

/**
 * Página que se descarga solo cuando se usa. Si el archivo ya no existe (se publicó una versión nueva con la
 * pestaña abierta) recarga una vez para tomar la actual; si aun así falla, lo explica en vez de quedar en blanco.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(async (): Promise<{ default: ComponentType<P> }> => {
    try {
      return { default: await load() };
    } catch {
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (navigator.onLine && Date.now() - last > 60_000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        location.reload();
        return new Promise(() => {}); // la página se está recargando
      }
      return { default: LoadFailed };
    }
  });
}

export const PageLoading = () => <div className="p-8 text-center text-ink-subtle">Cargando…</div>;

function LoadFailed() {
  return (
    <div role="alert" className="p-8 text-center text-ink-muted">
      <p>No se pudo abrir esta página. Revisa tu conexión.</p>
      <button type="button" onClick={() => location.reload()} className="mt-3 rounded-control bg-brand-700 px-4 py-2 font-semibold text-white">
        Volver a intentar
      </button>
    </div>
  );
}
