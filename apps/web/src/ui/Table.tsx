import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { SkeletonRows } from './Feedback';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Valor para ordenar. Sin él, la columna no se ordena. */
  sort?: (row: T) => string | number | null | undefined;
  /** Se oculta en pantallas angostas (el celular muestra solo lo esencial). */
  hideOnMobile?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

/**
 * Tabla común de la app: encabezados ordenables con aria-sort, fila completa clicable con un botón real
 * en la primera columna (para teclado y lectores de pantalla), relleno de carga y estado vacío.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowLabel,
  loading,
  empty,
  caption,
  initialSort,
  rowClassName,
}: {
  columns: Column<T>[];
  rows: T[] | null | undefined;
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Texto del botón de la fila para lectores de pantalla, p. ej. «Abrir Portátil 12». */
  rowLabel?: (row: T) => string;
  loading?: boolean;
  empty?: ReactNode;
  caption: string;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  rowClassName?: (row: T) => string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const sorted = useMemo(() => {
    if (!rows || !sort) return rows ?? [];
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const val = col.sort;
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'es', { numeric: true })) * factor;
    });
  }, [rows, sort, columns]);

  if (!rows && loading !== false) return <SkeletonRows />;
  if (rows && rows.length === 0) return <>{empty}</>;

  const toggle = (key: string) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  const hide = (c: Column<T>) => (c.hideOnMobile ? 'hidden md:table-cell' : '');

  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line bg-surface-muted text-left text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={`px-4 py-2.5 ${c.align === 'right' ? 'text-right' : ''} ${hide(c)}`}
                >
                  {c.sort ? (
                    <button className="inline-flex items-center gap-1 uppercase hover:text-ink" onClick={() => toggle(c.key)}>
                      {c.header}
                      {active ? sort!.dir === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} /> : <ChevronDown size={14} className="opacity-30" />}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`${onRowClick ? 'cursor-pointer hover:bg-surface-muted' : ''} ${rowClassName?.(row) ?? ''}`}
            >
              {columns.map((c, i) => (
                <td key={c.key} className={`px-4 py-3 align-middle ${c.align === 'right' ? 'text-right' : ''} ${hide(c)} ${c.className ?? ''}`}>
                  {i === 0 && onRowClick ? (
                    <button
                      className="text-left"
                      aria-label={rowLabel?.(row)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRowClick(row);
                      }}
                    >
                      {c.cell(row)}
                    </button>
                  ) : (
                    c.cell(row)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
