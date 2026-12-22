/**
 * Fechas en la zona horaria de cada organización, calculadas aquí y no en la base de datos:
 * así no depende de que el servidor MySQL tenga cargadas las zonas horarias (los hostings compartidos no suelen tenerlas).
 */
export type Bucket = 'day' | 'week' | 'month';

const parts = (d: Date, timeZone: string) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d)
    .reduce<Record<string, number>>((o, x) => (x.type === 'literal' ? o : { ...o, [x.type]: Number(x.value) }), {});
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour!, min: p.minute!, s: p.second! };
};

const key = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Día del calendario local, como 'AAAA-MM-DD'. */
export const localDay = (d: Date, timeZone: string) => {
  const p = parts(d, timeZone);
  return key(p.y, p.m, p.d);
};

/** Inicio del día, la semana (lunes) o el mes local que contiene d, como 'AAAA-MM-DD'. */
export function bucketOf(d: Date, timeZone: string, bucket: Bucket): string {
  const p = parts(d, timeZone);
  if (bucket === 'month') return key(p.y, p.m, 1);
  const day = new Date(Date.UTC(p.y, p.m - 1, p.d));
  if (bucket === 'week') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** Todos los inicios de periodo entre from y to, ambos incluidos. */
export function bucketsBetween(from: Date, to: Date, timeZone: string, bucket: Bucket): string[] {
  const last = bucketOf(to, timeZone, bucket);
  const out: string[] = [];
  const cur = new Date(`${bucketOf(from, timeZone, bucket)}T00:00:00Z`);
  while (out.length < 2000) {
    const k = cur.toISOString().slice(0, 10);
    if (k > last) break;
    out.push(k);
    if (bucket === 'month') cur.setUTCMonth(cur.getUTCMonth() + 1);
    else cur.setUTCDate(cur.getUTCDate() + (bucket === 'week' ? 7 : 1));
  }
  return out;
}

/** El instante en que empieza el día local 'AAAA-MM-DD'. */
export function localMidnight(day: string, timeZone: string): Date {
  const guess = new Date(`${day}T00:00:00Z`);
  let t = guess.getTime();
  // Dos pasadas bastan para los cambios de horario
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(t), timeZone);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
    t += guess.getTime() - shown;
  }
  return new Date(t);
}

/** Percentil continuo (como percentile_cont de SQL) de una lista de números. */
export function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const v = [...values].sort((a, b) => a - b);
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  return v[lo]! + (v[Math.min(lo + 1, v.length - 1)]! - v[lo]!) * (pos - lo);
}

/** Hora local (0 a 23). */
export const localHour = (d: Date, timeZone: string) => parts(d, timeZone).h;
