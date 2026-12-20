import { describe, expect, it } from 'vitest';
import { scannerBuffer } from '../src/lib/keyboardScanner';

function type(text: string, gap: number) {
  const b = scannerBuffer();
  let at = 1000;
  for (const c of text) b.key(c, (at += gap));
  return b.key('Enter', at + gap);
}

describe('lector USB o Bluetooth', () => {
  it('reconoce una ráfaga y no lo que escribe una persona', () => {
    expect(type('1020304050', 10)).toBe('1020304050');
    expect(type('1020304050', 150)).toBeNull();
    expect(type('12', 5)).toBeNull();
  });
  it('corrige el teclado en español y no mezcla dos lecturas', () => {
    expect(type("AÑPORT'0001", 10)).toBe('A:PORT-0001');
    const b = scannerBuffer();
    [...'9999'].forEach((c, i) => b.key(c, i));
    [...'1234'].forEach((c, i) => b.key(c, 500 + i));
    expect(b.key('Enter', 510)).toBe('1234');
  });
});
