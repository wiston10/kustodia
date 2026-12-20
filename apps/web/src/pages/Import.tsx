import { useState } from 'react';
import { Download, FileSpreadsheet, X } from 'lucide-react';
import { importTemplateCsv, type ImportResult, type ImportTable } from '@kustodia/shared';
import { api } from '../lib/api';
import { saveBlob } from '../lib/download';
import { IMPORT_KINDS, readImportFile, type ImportKind } from '../lib/importFile';
import { Alert, Button, Card } from '../ui';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Importar en dos pasos: primero se muestra qué pasaría y después se guarda. */
export function ImportPanel({ kind, onClose, onDone }: { kind: ImportKind; onClose: () => void; onDone: () => void }) {
  const cfg = IMPORT_KINDS[kind];
  const [file, setFile] = useState<{ name: string; table: ImportTable; preview: ImportResult | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const send = (table: ImportTable, dryRun: boolean) =>
    api<ImportResult>(cfg.path, { body: { [cfg.field]: table.rows.map((r) => r.values), dryRun } });

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const pick = (f: File | undefined) =>
    f &&
    run(async () => {
      setDone(null);
      setFile(null);
      const table = await readImportFile(f, kind);
      if (table.rows.length > 5000) throw new Error('El archivo tiene más de 5.000 filas. Divídelo en partes.');
      setFile({ name: f.name, table, preview: null });
      if (table.rows.length) setFile({ name: f.name, table, preview: await send(table, true) });
    });
  const confirmImport = () =>
    file &&
    run(async () => {
      setDone(await send(file.table, false));
      setFile(null);
      onDone();
    });

  const problems = file
    ? [...file.table.errors, ...(file.preview?.errors ?? []).map((e) => ({ row: file.table.rows[e.index].row, message: e.message }))].sort((a, b) => a.row - b.row)
    : [];
  const total = file?.preview ? file.preview.created + file.preview.updated : 0;
  const shown = cfg.columns.filter((c) => file?.table.rows.some((r) => r.values[c.key]));

  return (
    <Card className="mb-4 space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Importar {kind} desde Excel o CSV</h2>
        <Button variant="ghost" onClick={onClose} aria-label="Cerrar">
          <X size={16} />
        </Button>
      </div>
      <p className="text-slate-600">
        Columnas: {cfg.columns.map((c) => (c.required ? `${c.label} (obligatoria)` : c.label)).join(', ')}. Si el código ya existe, se actualizan sus datos.
      </p>
      <div className="flex flex-wrap gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white hover:bg-brand-800">
          <FileSpreadsheet size={16} /> Elegir archivo
          <input type="file" accept=".xlsx,.xls,.csv,text/csv" className="hidden" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />
        </label>
        <Button variant="secondary" onClick={() => saveBlob(new Blob([importTemplateCsv([...cfg.columns])], { type: 'text/csv' }), `plantilla-${kind}.csv`)}>
          <Download size={16} /> Descargar plantilla
        </Button>
      </div>
      {busy && <p className="text-slate-500">Revisando…</p>}
      {error && <Alert>{error}</Alert>}
      {done && (
        <Alert kind="ok">
          Listo: {plural(done.created, 'nuevo', 'nuevos')} y {plural(done.updated, 'actualizado', 'actualizados')}.
        </Alert>
      )}
      {file && (
        <>
          {shown.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>{shown.map((c) => <th key={c.key} className="px-2 py-1.5">{c.label}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {file.table.rows.slice(0, 5).map((r) => (
                    <tr key={r.row}>{shown.map((c) => <td key={c.key} className="px-2 py-1.5">{r.values[c.key] ?? ''}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {file.table.ignored.length > 0 && <Alert kind="info">Columnas que no se usan: {file.table.ignored.join(', ')}.</Alert>}
          {problems.length > 0 && (
            <Alert kind="warn">
              <b>{plural(problems.length, 'fila no se importará', 'filas no se importarán')}:</b>
              <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">
                {problems.slice(0, 100).map((p, i) => <li key={i}>Fila {p.row}: {p.message}</li>)}
              </ul>
            </Alert>
          )}
          {file.preview && total > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy} onClick={confirmImport}>Importar {total}</Button>
              <span className="text-slate-600">
                {plural(file.preview.created, 'nuevo', 'nuevos')}, {plural(file.preview.updated, 'actualizado', 'actualizados')}
                {file.preview.newCategories?.length ? `. Se crearán las categorías ${file.preview.newCategories.join(', ')}` : ''}.
              </span>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
