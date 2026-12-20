import { describe, expect, it } from 'vitest';
import { codeVariants, fixKeyboardLayout, parseCard, parseCardText, parseScan } from '../src';

/** Cédula inventada con la misma distribución de campos que la real. */
function cedula(shift = 0) {
  const b = new Uint8Array(531);
  const put = (at: number, s: string) => [...s].forEach((c, i) => (b[at + shift + i] = c.charCodeAt(0)));
  put(24, 'PubDSK_1');
  put(40, '16434054');
  put(48, '0051907053');
  put(58, 'MUÑOZ');
  put(81, 'MARIN');
  put(104, 'MARIA');
  put(127, 'GABRIELA');
  put(151, 'F19670128');
  put(166, 'O+');
  return b;
}

describe('carnet', () => {
  it('lee documento y nombre de la cédula y descarta el resto', () => {
    for (const shift of [0, 1, -1]) expect(parseCard('', cedula(shift))).toEqual({ code: '51907053', fullName: 'Maria Gabriela Muñoz Marin' });
  });

  it('con lector USB solo toma el documento de la cédula', () => {
    expect(parseCard('0212345PubDSK_1164340540051907053MUNOZMARINMARIA0F19670128')).toEqual({ code: '51907053' });
  });

  it('entiende códigos simples, los de Kustodia, enlaces y QR con datos', () => {
    expect(parseCard('20231015')).toEqual({ code: '20231015' });
    expect(parseCard('P:1001')).toEqual({ code: '1001' });
    expect(parseCard('https://carnet.edu.co/verificar?id=88121')).toEqual({ code: '88121' });
    expect(parseCard('Nombre: Ana Pérez; CC: 1.020.304.050; Programa: Derecho')).toEqual({ code: '1020304050', fullName: 'Ana Pérez', groupName: 'Derecho' });
    expect(parseCard('x'.repeat(80))).toBeNull(); // recortarlo confundiría a dos personas
    expect(parseCard('  ')).toBeNull();
  });

  it('prueba el número con y sin ceros de relleno', () => {
    expect(codeVariants('000123')).toEqual(['000123', '123']);
    expect(codeVariants('A01')).toEqual(['A01']);
  });

  it('corrige el lector USB con teclado en español', () => {
    expect(parseScan(fixKeyboardLayout("AÑPORT'0001"))).toEqual({ kind: 'activo', code: 'PORT-0001' });
    expect(fixKeyboardLayout("ANA D'ARCO")).toBe("ANA D'ARCO");
  });

  it('saca los datos del texto de una foto', () => {
    expect(parseCardText('UNIVERSIDAD DEL EJEMPLO\nESTUDIANTE\nANA MARÍA PÉREZ GÓMEZ\nC.C. 1.020.304.050\nPrograma: Ingeniería de Sistemas\nVence 12/12/2027')).toEqual({
      code: '1020304050', fullName: 'Ana María Pérez Gómez', groupName: 'Ingeniería de Sistemas',
    });
    expect(parseCardText('COLEGIO X\nApellidos\nRUIZ DÍAZ\nNombres\nLUIS\nGrado 11A\n3001234567\n98765432')).toEqual({ code: '98765432', fullName: 'Luis Ruiz Díaz', groupName: '11A' });
    expect(parseCardText('~~ ###')).toEqual({});
  });
});
