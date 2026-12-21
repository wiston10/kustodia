import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** Bloque gris que ocupa el lugar del contenido mientras carga. */
export const Skeleton = ({ className = 'h-4 w-full' }: { className?: string }) => (
  <div aria-hidden className={`animate-shimmer rounded-md bg-slate-200/80 ${className}`} />
);

/** Filas de relleno para listas y tablas. Anuncia la carga a los lectores de pantalla. */
export function SkeletonRows({ rows = 5, label = 'Cargando…' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 p-4">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className={`h-3.5 ${i % 2 ? 'w-1/2' : 'w-2/3'}`} />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Estado vacío con explicación y, si aplica, la acción que lo resuelve. */
export function EmptyState({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {Icon && (
        <span className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-700">
          <Icon size={22} aria-hidden />
        </span>
      )}
      <p className="font-semibold text-ink">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-ink-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
