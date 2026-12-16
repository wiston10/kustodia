import { describe, expect, it } from 'vitest';
import { parseBorrowersCsv } from '../src/pages/Borrowers';

describe('importación CSV de personas', () => {
  it('acepta ; o , con encabezado opcional y columnas opcionales', () => {
    const csv = 'codigo;nombre;grupo\n1001;Ana Pérez;11A\n"1002";"Beto";\n;sin código\n';
    expect(parseBorrowersCsv(csv)).toEqual([
      { code: '1001', fullName: 'Ana Pérez', groupName: '11A' },
      { code: '1002', fullName: 'Beto' },
    ]);
    expect(parseBorrowersCsv('E-1,Carlos,Bodega,c@x.co,300')).toEqual([
      { code: 'E-1', fullName: 'Carlos', groupName: 'Bodega', email: 'c@x.co', phone: '300' },
    ]);
  });
});
