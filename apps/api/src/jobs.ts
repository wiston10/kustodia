import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db/db';

export interface Job {
  name: string;
  run(): Promise<unknown>;
}

// Nombre fijo del candado de tareas de Kustodia en la base de datos.
const LOCK_NAME = 'kustodia_tareas';

/** Tareas periódicas (vencimiento de planes, avisos, webhooks). Con varias réplicas solo una las corre a la vez. */
export function createJobs(db: Db, jobs: Job[], log: Pick<FastifyBaseLogger, 'error'>) {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | null = null;

  async function runOnce() {
    const client = await db.pool.connect();
    try {
      const locked = (await client.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':', $1), 0) AS ok", [LOCK_NAME])).rows[0].ok;
      if (!Number(locked)) return;
      try {
        for (const job of jobs) {
          try {
            await job.run();
          } catch (err) {
            log.error({ err, job: job.name }, 'Falló una tarea periódica'); // una falla no frena las demás
          }
        }
      } finally {
        await client.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':', $1))", [LOCK_NAME]);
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
