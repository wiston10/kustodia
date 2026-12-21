import { describe, expect, it } from 'vitest';
import { planIncludes } from '../src/lib/planContents';

describe('qué incluye cada plan en la página principal', () => {
  it('Gratis muestra lo esencial y sus límites', () => {
    const g = planIncludes('gratis');
    expect(g.heading).toBe('Incluye:');
    expect(g.opens).toContain('Préstamos y devoluciones con QR');
    expect(g.limits).toEqual(['2 usuarios', '1 sede']);
  });
  it('cada plan pago muestra solo lo que suma sobre el anterior', () => {
    expect(planIncludes('basico')).toMatchObject({ heading: 'Todo lo de Gratis, más:', limits: ['10 usuarios', '3 sedes'] });
    expect(planIncludes('basico').opens).toContain('Reservas');
    const pro = planIncludes('pro');
    expect(pro.opens).toContain('Asistente con IA');
    expect(pro.opens).not.toContain('Reservas');
    expect(pro.limits).toEqual(['50 usuarios', 'Sedes sin límite', '100 preguntas al día al asistente']);
    const emp = planIncludes('empresarial');
    expect(emp.opens).toEqual(['Lockers inteligentes', 'Marca blanca y dominio propio', 'Exportar toda la auditoría']);
    expect(emp.limits).toEqual(['Usuarios sin límite', 'Sedes sin límite', '1.000 preguntas al día al asistente', 'Soporte prioritario']);
  });
});
