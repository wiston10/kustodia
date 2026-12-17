import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { systemClock, type Clock } from './clock';

/**
 * Retos de un solo uso guardados en memoria con vencimiento. Sirven para la clave dinámica del login y para
 * los retos de WebAuthn. Con varias réplicas de la API habría que moverlos a Redis o a la base.
 */
export class ChallengeStore<T> {
  private items = new Map<string, { value: T; expires: number }>();
  constructor(private readonly ttlMs: number, private readonly clock: Clock = systemClock, private readonly max = 10_000) {}

  put(value: T, id = randomBytes(16).toString('base64url')): string {
    const now = this.clock.now().getTime();
    if (this.items.size >= this.max) {
      for (const [k, v] of this.items) if (v.expires <= now) this.items.delete(k);
      if (this.items.size >= this.max) this.items.delete(this.items.keys().next().value!);
    }
    this.items.set(id, { value, expires: now + this.ttlMs });
    return id;
  }

  /** Devuelve el valor y lo borra (un solo uso). null si no existe o venció. */
  take(id: string | undefined): T | null {
    if (!id) return null;
    const it = this.items.get(id);
    this.items.delete(id);
    if (!it || it.expires <= this.clock.now().getTime()) return null;
    return it.value;
  }
}

export const DYNAMIC_CODE_SECONDS = 45;

/** Clave dinámica de 4 dígitos que la persona debe copiar para iniciar sesión (frena robots y ataques automatizados). */
export class DynamicCodes {
  private store: ChallengeStore<string>;
  constructor(clock: Clock = systemClock) {
    this.store = new ChallengeStore<string>(DYNAMIC_CODE_SECONDS * 1000, clock);
  }
  issue() {
    const code = String(randomInt(1000, 10000));
    return { id: this.store.put(code), code, expiresInSeconds: DYNAMIC_CODE_SECONDS };
  }
  verify(id: string | undefined, code: string | undefined): boolean {
    const expected = this.store.take(id);
    if (!expected || !code || code.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(expected), Buffer.from(code));
  }
}
