import { describe, expect, it } from 'vitest';
import { allowedActions, conditionsMatch } from '../src/automation';

describe('reglas automáticas', () => {
  it('solo ofrece acciones que aplican y no deja que una regla se alimente a sí misma', () => {
    expect(allowedActions('prestamo.vencido')).toEqual(['avisar', 'abrir_incidencia', 'advertir_persona']);
    expect(allowedActions('activo.baja')).toEqual(['avisar', 'abrir_incidencia']);
    expect(allowedActions('incidencia.abierta')).toEqual(['avisar']);
    expect(allowedActions('persona.sancionada')).toEqual(['avisar']);
  });
  it('las condiciones miran categoría, sede y valor del activo', () => {
    const a = { categoryId: 'c1', siteId: 's1', value: 500 };
    expect(conditionsMatch({}, null)).toBe(true);
    expect(conditionsMatch({ categoryId: 'c1', minValue: 500 }, a)).toBe(true);
    expect(conditionsMatch({ minValue: 501 }, a)).toBe(false);
    expect(conditionsMatch({ siteId: 's2' }, a)).toBe(false);
    expect(conditionsMatch({ categoryId: 'c1' }, null)).toBe(false);
  });
});
