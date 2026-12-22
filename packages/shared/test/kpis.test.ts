import { describe, expect, it } from 'vitest';
import { bestWorst, ratio, SITE_KPI_KEYS, SITE_KPIS, siteKpis, sumCounts, type SiteKpiRow } from '../src';

const base = { assets: 10, usable: 8, loanHours: 120, loans: 4, late: 1, overdueNow: 0, openIncidents: 2, resolutionHours: 5, maintenanceCost: 0, lossValue: 0, inventoryValue: 0 };

describe('indicadores por sede', () => {
  it('cada indicador tiene definición y fórmula', () => {
    expect(SITE_KPIS.map((k) => k.key)).toEqual([...SITE_KPI_KEYS]);
    for (const k of SITE_KPIS) expect(k.definition.length && k.formula.length).toBeTruthy();
  });
  it('sin base no hay proporción', () => {
    expect(ratio(1, 0)).toBeNull();
    expect(ratio(3, 2)).toBe(1);
    expect(siteKpis({ ...base, assets: 0, usable: 0, loans: 0, late: 0 }, 24)).toMatchObject({ availability: null, utilization: null, onTime: null });
  });
  it('calcula según la definición', () => {
    expect(siteKpis(base, 24)).toMatchObject({ availability: 0.8, utilization: 0.5, onTime: 0.75 });
  });
  it('suma sedes y pondera el tiempo de resolución', () => {
    const s = sumCounts([{ ...base, closedIncidents: 1, resolutionHours: 10 }, { ...base, closedIncidents: 3, resolutionHours: 2 }, { ...base, closedIncidents: 0, resolutionHours: null }]);
    expect(s).toMatchObject({ assets: 30, loans: 12, closedIncidents: 4 });
    expect(s.resolutionHours).toBe(4);
  });
  it('marca mejor y peor solo si comparar tiene sentido', () => {
    const rows: SiteKpiRow[] = [
      { siteId: 'a', name: 'A', values: siteKpis({ ...base, overdueNow: 3 }, 24) },
      { siteId: 'b', name: 'B', values: siteKpis({ ...base, usable: 10 }, 24) },
    ];
    expect(bestWorst(rows, 'availability')).toEqual({ best: ['b'], worst: ['a'] });
    expect(bestWorst(rows, 'overdueNow')).toEqual({ best: ['b'], worst: ['a'] });
    expect(bestWorst(rows, 'onTime')).toEqual({ best: [], worst: [] });
    expect(bestWorst(rows, 'assets')).toEqual({ best: [], worst: [] });
    expect(bestWorst(rows.slice(0, 1), 'availability')).toEqual({ best: [], worst: [] });
    // Empatadas: se marcan todas
    const three = [...rows, { siteId: 'c', name: 'C', values: siteKpis({ ...base, usable: 10 }, 24) }];
    expect(bestWorst(three, 'availability')).toEqual({ best: ['b', 'c'], worst: ['a'] });
  });
});
