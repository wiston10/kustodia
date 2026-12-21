import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { inputCls } from './styles';

/**
 * Diálogos de la app en lugar de confirm() y prompt() del navegador: se ven igual en todos los equipos,
 * funcionan dentro de la app nativa y se manejan con teclado (el <dialog> nativo atrapa el foco y cierra con Esc).
 * Se usan como funciones: `if (!(await confirmDialog({ … }))) return;`. <DialogHost /> va una vez en la raíz.
 */

export interface PromptField {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea';
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  min?: number;
  max?: number;
  hint?: string;
}

interface Base {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}
type Request =
  | (Base & { id: number; kind: 'confirm'; resolve: (ok: boolean) => void })
  | (Base & { id: number; kind: 'prompt'; fields: PromptField[]; resolve: (values: Record<string, string> | null) => void });

let queue: Request[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
const push = (r: DistributiveOmit<Request, 'id'>) => {
  queue = [...queue, { ...r, id: ++seq } as Request];
  emit();
};
const shift = () => {
  queue = queue.slice(1);
  emit();
};

/** Con solo un texto, el texto es la pregunta. Si empieza por Borrar, Quitar, Revocar o Desactivar, el botón va en rojo. */
export const confirmDialog = (opts: Base | string) => {
  const o: Base = typeof opts === 'string' ? { title: opts, danger: /^¿?(borrar|quitar|revocar|desactivar|eliminar)/i.test(opts) } : opts;
  return new Promise<boolean>((resolve) => push({ ...o, kind: 'confirm', resolve }));
};

export const promptDialog = (opts: Base & { fields: PromptField[] }) =>
  new Promise<Record<string, string> | null>((resolve) => push({ ...opts, kind: 'prompt', resolve }));

export function DialogHost() {
  const current = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => queue[0] ?? null
  );
  return current ? <DialogView key={current.id} req={current} /> : null;
}

function DialogView({ req }: { req: Request }) {
  const ref = useRef<HTMLDialogElement>(null);
  const done = useRef(false);
  const [values, setValues] = useState<Record<string, string>>(() =>
    req.kind === 'prompt' ? Object.fromEntries(req.fields.map((f) => [f.name, f.defaultValue ?? ''])) : {}
  );

  const finish = (ok: boolean) => {
    if (done.current) return;
    done.current = true;
    ref.current?.close();
    if (req.kind === 'confirm') req.resolve(ok);
    else req.resolve(ok ? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])) : null);
    shift();
  };

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Esc o cerrar desde el sistema cuenta como cancelar
    const onClose = () => finish(false);
    d?.addEventListener('close', onClose);
    return () => d?.removeEventListener('close', onClose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="dlg-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-panel border border-line bg-surface p-0 text-ink shadow-overlay"
      onClick={(e) => e.target === ref.current && finish(false)}
    >
      <form
        method="dialog"
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          finish(true);
        }}
      >
        <h2 id="dlg-title" className="text-base font-semibold">
          {req.title}
        </h2>
        {req.description && <div className="text-sm text-ink-muted">{req.description}</div>}
        {req.kind === 'prompt' &&
          req.fields.map((f, i) => (
            <label key={f.name} className="block text-sm">
              <span className="mb-1 block font-medium">{f.label}</span>
              {f.type === 'textarea' ? (
                <textarea
                  className={inputCls}
                  rows={3}
                  autoFocus={i === 0}
                  required={f.required}
                  minLength={f.minLength}
                  placeholder={f.placeholder}
                  value={values[f.name]}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                />
              ) : (
                <input
                  className={inputCls}
                  type={f.type ?? 'text'}
                  autoFocus={i === 0}
                  required={f.required}
                  minLength={f.minLength}
                  min={f.min}
                  max={f.max}
                  placeholder={f.placeholder}
                  value={values[f.name]}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                />
              )}
              {f.hint && <span className="mt-1 block text-xs text-ink-subtle">{f.hint}</span>}
            </label>
          ))}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="rounded-control border border-line-strong bg-surface px-3 py-2 text-sm font-semibold hover:bg-surface-muted"
            onClick={() => finish(false)}
            autoFocus={req.kind === 'confirm'}
          >
            {req.cancelLabel ?? 'Cancelar'}
          </button>
          <button
            type="submit"
            className={`rounded-control px-3 py-2 text-sm font-semibold text-white ${req.danger ? 'bg-danger-700 hover:bg-danger-600' : 'bg-brand-700 hover:bg-brand-800'}`}
          >
            {req.confirmLabel ?? 'Aceptar'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
