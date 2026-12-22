import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from '../src/lib/router';

describe('rutas con dirección', () => {
  it('ida y vuelta entre ruta y dirección', () => {
    const routes: Route[] = [
      { page: 'panel' },
      { page: 'activos' },
      { page: 'activos', id: '0b1c2d3e-aaaa-bbbb-cccc-1234567890ab' },
      { page: 'personas', id: 'abc' },
      { page: 'prestamos', id: 'p-1' },
      { page: 'ajustes' },
      { page: 'ajustes', section: 'equipo' },
      { page: 'informes' },
    ];
    for (const r of routes) expect(parseRoute(routePath(r))).toEqual(r);
  });

  it('lo desconocido y las páginas de entrada llevan al panel', () => {
    expect(parseRoute('/')).toEqual({ page: 'panel' });
    expect(parseRoute('/entrar')).toEqual({ page: 'panel' });
    expect(parseRoute('/registro')).toEqual({ page: 'panel' });
    expect(parseRoute('/nada/que/ver')).toEqual({ page: 'panel' });
  });

  it('ignora secciones e ids que no son válidos', () => {
    expect(parseRoute('/ajustes/otra')).toEqual({ page: 'ajustes' });
    expect(parseRoute('/activos/%3Cscript%3E')).toEqual({ page: 'activos' });
  });

  it('respeta los accesos antiguos: regreso de pago y acceso directo al escáner', () => {
    expect(parseRoute('/', '?pago=wompi&id=123')).toEqual({ page: 'ajustes', section: 'plan' });
    expect(parseRoute('/', '?pago=cancelado')).toEqual({ page: 'ajustes', section: 'plan' });
    expect(parseRoute('/', '?escanear')).toEqual({ page: 'escanear' });
  });
});

describe('filtro de garantía', () => {
  it('ida y vuelta de /activos?garantia=por_vencer; lo desconocido se ignora', () => {
    expect(parseRoute('/activos', '?garantia=por_vencer')).toEqual({ page: 'activos', warranty: 'por_vencer' });
    expect(routePath({ page: 'activos', warranty: 'vencida' })).toBe('/activos?garantia=vencida');
    expect(parseRoute('/activos', '?garantia=otra')).toEqual({ page: 'activos' });
  });
});

describe('centro de operaciones', () => {
  it('tiene su dirección', () => {
    expect(parseRoute('/operaciones')).toEqual({ page: 'operaciones' });
    expect(routePath({ page: 'operaciones' })).toBe('/operaciones');
  });
});

describe('incidencias', () => {
  it('lista y detalle tienen dirección', () => {
    expect(parseRoute('/incidencias')).toEqual({ page: 'incidencias' });
    expect(parseRoute('/incidencias/4a7c6f0e-0000-4000-8000-000000000001')).toEqual({ page: 'incidencias', id: '4a7c6f0e-0000-4000-8000-000000000001' });
    expect(routePath({ page: 'incidencias', id: 'abc' })).toBe('/incidencias/abc');
  });
});
