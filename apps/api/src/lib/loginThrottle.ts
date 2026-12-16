import { Clock, systemClock } from './clock';

interface Entry {
  failures: number;
  lockedUntil: number;
}

/**
 * Bloqueo temporal por cuenta tras varios intentos fallidos.
 * Se guarda en memoria: suficiente para una sola instancia de la API.
 */
export class LoginThrottle {
  private entries = new Map<string, Entry>();

  constructor(
    private readonly maxAttempts = 5,
    private readonly lockMs = 5 * 60_000,
    private readonly clock: Clock = systemClock
  ) {}

  /** Segundos que faltan de bloqueo, o 0 si puede intentar. */
  lockedSeconds(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    const remaining = e.lockedUntil - this.clock.now().getTime();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  recordFailure(key: string): void {
    const e = this.entries.get(key) ?? { failures: 0, lockedUntil: 0 };
    e.failures += 1;
    if (e.failures >= this.maxAttempts) {
      e.lockedUntil = this.clock.now().getTime() + this.lockMs;
      e.failures = 0;
    }
    this.entries.set(key, e);
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }
}
