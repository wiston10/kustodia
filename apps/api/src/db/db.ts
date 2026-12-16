import pg from 'pg';

export type Queryable = pg.Pool | pg.PoolClient;

export interface Db {
  pool: pg.Pool;
  /** Ejecuta fn dentro de una transacción; hace ROLLBACK si lanza. */
  tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T>;
}

export function createDb(pool: pg.Pool): Db {
  return {
    pool,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

/** Error de Postgres por índice único (código 23505). */
export const isUniqueViolation = (e: unknown, constraint?: string) =>
  (e as { code?: string })?.code === '23505' &&
  (!constraint || (e as { constraint?: string }).constraint === constraint);
