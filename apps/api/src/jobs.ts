import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db/db';

export interface Job {
  name: string;
  run(): Promise<unknown>;
}

// Número arbitrario y fijo: identifica el candado de tareas de Kustodia en Postgres.
const LOCK_ID = 727_401;

/** Tareas periódicas (vencimiento de planes, avisos, webhooks). Con varias réplicas solo una las corre a la vez. */
export function createJobs(db: Db, jobs: Job[], log: Pick<FastifyBaseLogger, 'error'>) {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | null = null;

  async function runOnce() {
    const client = await db.pool.connect();
    try {
      const locked = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID])).rows[0].ok;
      if (!locked) return;
      try {
        for (const job of jobs) {
          try {
            await job.run();
          } catch (err) {
            log.error({ err, job: job.name }, 'Falló una tarea periódica'); // una falla no frena las demás
          }
        }
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
      }
    } finally {
      client.release();
    }
  }
  const run = () => (running ??= runOnce().finally(() => (running = null)));

  return {
    run,
    start(everyMs = 60_000) {
      const tick = () => run().catch((err) => log.error({ err }, 'No se pudieron correr las tareas periódicas'));
      tick();
      timer = setInterval(tick, everyMs);
    },
    async stop() {
      clearInterval(timer);
      await running?.catch(() => {});
    },
  };
}
export type Jobs = ReturnType<typeof createJobs>;
