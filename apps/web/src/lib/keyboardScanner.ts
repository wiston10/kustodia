import { useEffect, useRef } from 'react';
import { fixKeyboardLayout } from '@kustodia/shared';

const GAP_MS = 100; // entre teclas; nadie escribe así de rápido de forma sostenida
const MIN_LENGTH = 4;

/** Junta teclas rápidas terminadas en Enter o Tab. Aparte del hook para poder probarlo. */
export function scannerBuffer() {
  let text = '';
  let last = 0;
  return {
    /** Devuelve el código cuando la tecla lo termina. */
    key(key: string, at: number): string | null {
      if (at - last > GAP_MS) text = '';
      last = at;
      if (key === 'Enter' || key === 'Tab') {
        const done = text.length >= MIN_LENGTH ? fixKeyboardLayout(text) : null;
        text = '';
        return done;
      }
      if (key.length === 1) text += key;
      return null;
    },
  };
}

const isEditable = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select'));

/**
 * Lectores USB o Bluetooth que se comportan como un teclado: funcionan sin tocar ningún campo.
 * Si el cursor está dentro de un campo, el código entra ahí como si se hubiera escrito.
 */
export function useKeyboardScanner(onCode: (text: string) => void, active = true) {
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    if (!active) return;
    const buffer = scannerBuffer();
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditable(document.activeElement)) return;
      const code = buffer.key(e.key, e.timeStamp);
      if (!code) return;
      e.preventDefault(); // que el Enter del lector no oprima el botón que tenga el foco
      cb.current(code);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
}
