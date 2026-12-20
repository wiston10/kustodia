import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { decodeText, readImportFile } from '../src/lib/importFile';

const csv = (text: string | Uint8Array<ArrayBuffer>) => new File([text], 'personas.csv');
const values = async (f: File, kind: 'personas' | 'activos' = 'personas') => (await readImportFile(f, kind)).rows.map((r) => r.values);

describe('archivos de importación', () => {
  it('acepta ; o , con encabezado opcional y columnas opcionales', async () => {
    expect(await values(csv('codigo;nombre;grupo\n1001;Ana Pérez;11A\n"1002";"Beto";\n;sin código\n'))).toEqual([
      { code: '1001', fullName: 'Ana Pérez', groupName: '11A' },
      { code: '1002', fullName: 'Beto' },
    ]);
    expect(await values(csv('E-1,Carlos,Bodega,c@x.co,300'))).toEqual([
      { code: 'E-1', fullName: 'Carlos', groupName: 'Bodega', email: 'c@x.co', phone: '300' },
    ]);
  });

  it('conserva las tildes de los CSV que Excel guarda en Latin-1', () => {
    expect(decodeText(new Uint8Array([0x50, 0xe9, 0x72, 0x65, 0x7a]).buffer)).toBe('Pérez');
  });

  it('lee un .xlsx real', async () => {
    const buf = await writeXlsxFile([
      [{ value: 'Equipo' }, { value: 'Placa' }, { value: 'Valor' }],
      [{ value: 'Cámara Sony' }, { value: 123 }, { value: 2500000 }],
    ]).toBuffer();
    expect(await values(new File([new Uint8Array(buf)], 'activos.xlsx'), 'activos')).toEqual([{ name: 'Cámara Sony', code: '123', value: '2500000' }]);
  });
});
