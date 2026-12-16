/** Reloj inyectable para poder probar reglas que dependen de la fecha. */
export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };
