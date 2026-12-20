import { describe, expect, it } from 'vitest';
import { addMonths, ASSET_COLUMNS, BORROWER_COLUMNS, importTemplateCsv, parseCondition, parseCsv, parseMoney, parsePlanPrices, readTable } from '../src';

describe('importación', () => {
  it('lee CSV con comillas, separadores y saltos dentro de una celda', () => {
    expect(parseCsv('\uFEFFa,b\r\n"uno, dos","di ""hola""\nya"\r\n')).toEqual([['a', 'b'], ['uno, dos', 'di "hola"\nya']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('reconoce encabezados en otro orden, con tildes y alias, aunque haya un título encima', () => {
    const t = readTable(
      [['Inventario 2026'], [], ['PLACA', 'Equipo', 'Color', 'Categoria'], ['P-1', 'Taladro', 'Rojo', 'Herramientas'], ['P-2', '', '', '']],
      ASSET_COLUMNS
    );
    expect(t.rows).toEqual([{ row: 4, values: { code: 'P-1', name: 'Taladro', category: 'Herramientas' } }]);
    expect(t.ignored).toEqual(['Color']);
    expect(t.errors).toEqual([{ row: 5, message: 'Falta nombre.' }]);
  });

  it('avisa si falta el encabezado y acepta celdas numéricas de Excel', () => {
    expect(readTable([['x', 'y']], ASSET_COLUMNS).errors[0].message).toContain('"Nombre"');
    expect(readTable([['Documento', 'Nombre'], [1020304050, 'Ana']], BORROWER_COLUMNS).rows[0].values.code).toBe('1020304050');
  });

  it('interpreta dinero y estados', () => {
    expect(['$ 1.500.000', '1,500,000.50', '1500000', '12,5', 'n/a'].map(parseMoney)).toEqual([1500000, 1500000.5, 1500000, 12.5, null]);
    expect(['Dañado', 'BUENO', 'raro'].map(parseCondition)).toEqual(['danado', 'bueno', null]);
  });

  it('la plantilla se puede volver a leer', () => {
    expect(readTable(parseCsv(importTemplateCsv(ASSET_COLUMNS)), ASSET_COLUMNS).rows).toHaveLength(1);
  });
});

describe('planes', () => {
  it('suma meses sin saltarse febrero y valida los precios', () => {
    expect(addMonths(new Date('2027-01-31T10:00:00Z'), 1).toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addMonths(new Date('2026-12-15T00:00:00Z'), 3).toISOString()).toBe('2027-03-15T00:00:00.000Z');
    expect(() => parsePlanPrices('oro:100')).toThrow();
  });
});
