import { useSyncExternalStore } from 'react';
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react';

/** Avisos breves que no interrumpen: «Guardado», «Se cerraron sus sesiones». <Toaster /> va una vez en la raíz. */

type Kind = 'ok' | 'error' | 'info' | 'warn';
interface Item {
  id: number;
  kind: Kind;
  text: string;
}

let items: Item[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const dismiss = (id: number) => {
  items = items.filter((t) => t.id !== id);
  emit();
};

export function toast(text: string, kind: Kind = 'ok') {
  const id = ++seq;
  items = [...items.slice(-3), { id, kind, text }];
  emit();
  setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 4000);
}

const ICON = { ok: CheckCircle2, error: XCircle, info: Info, warn: TriangleAlert };
const COLOR = { ok: 'text-success-600', error: 'text-danger-600', info: 'text-info-600', warn: 'text-warning-600' };

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => items
  );
  return (
    <div aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6">
      {list.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex w-full max-w-sm animate-toast-in items-start gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm text-ink shadow-raised"
          >
            <Icon size={18} className={`mt-0.5 shrink-0 ${COLOR[t.kind]}`} aria-hidden />
            <span className="flex-1">{t.text}</span>
            <button onClick={() => dismiss(t.id)} className="text-ink-subtle hover:text-ink" aria-label="Cerrar aviso">
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
