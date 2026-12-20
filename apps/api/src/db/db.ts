import mysql from 'mysql2/promise';

/**
 * Base de datos MySQL / MariaDB (la de Hostinger). Las consultas se escriben con $1, $2… como siempre en Kustodia;
 * aquí se pasan a los ? de MySQL. Un mismo $n puede repetirse.
 */
export interface QueryResult<R = any> {
  rows: R[];
  rowCount: number;
  /** Id generado por AUTO_INCREMENT en un INSERT. */
  insertId?: number;
}

export interface Queryable {
  query<R = any>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
}

export interface Client extends Queryable {
  release(): void;
}

export interface Pool extends Queryable {
  connect(): Promise<Client>;
  end(): Promise<void>;
}

export interface Db {
  pool: Pool;
  /** Ejecuta fn dentro de una transacción; hace ROLLBACK si lanza. */
  tx<T>(fn: (c: Client) => Promise<T>): Promise<T>;
}

/** Columnas JSON: MariaDB las entrega como texto y aquí se convierten en objetos, como hacía Postgres. */
const JSON_COLUMNS = new Set([
  'policy', 'notify', 'portal', 'location', 'branding', 'privacy', 'data', 'payload', 'events', 'transports',
  'photos', 'photos_out', 'photos_in', 'damages', 'params',
]);

const options = (url: string): mysql.PoolOptions => ({
  uri: url,
  timezone: 'Z',
  dateStrings: ['DATE'],
  supportBigNumbers: true,
  bigNumberStrings: true,
  multipleStatements: false,
  charset: 'utf8mb4_unicode_ci',
  typeCast(field, next) {
    if (field.type === 'TINY' && field.length === 1) {
      const v = field.string();
      return v === null ? null : v === '1';
    }
    if (JSON_COLUMNS.has(field.name) && (field.type === 'BLOB' || field.type === 'VAR_STRING' || field.type === 'STRING' || field.type === 'JSON')) {
      const v = field.string('utf8');
      return v === null ? null : JSON.parse(v);
    }
    return next();
  },
});

/** Convierte $1…$n en ? y ordena los valores; deja intacto lo que va entre comillas. */
export function toMysql(sql: string, params: unknown[] = []): [string, unknown[]] {
  const out: unknown[] = [];
  let text = '';
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (quote) {
      text += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      text += ch;
      continue;
    }
    if (ch === '$' && /\d/.test(sql[i + 1] ?? '')) {
      let j = i + 1;
      while (/\d/.test(sql[j] ?? '')) j++;
      const n = Number(sql.slice(i + 1, j));
      if (n < 1 || n > params.length) throw new Error(`Falta el parámetro $${n}`);
      out.push(value(params[n - 1]));
      text += '?';
      i = j - 1;
      continue;
    }
    text += ch;
  }
  return [text, out];
}

/** Objetos a JSON como hacía Postgres con JSONB. Los arreglos se dejan: mysql2 los vuelve listas para IN (…). */
function value(v: unknown): unknown {
  if (v === undefined) return null;
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v)) return JSON.stringify(v);
  return v;
}

async function run<R>(conn: mysql.Pool | mysql.PoolConnection, sql: string, params?: unknown[]): Promise<QueryResult<R>> {
  const [text, values] = toMysql(sql, params);
  const [res] = await conn.query(text, values);
  if (Array.isArray(res)) return { rows: res as R[], rowCount: (res as unknown[]).length };
  const header = res as mysql.ResultSetHeader;
  return { rows: [], rowCount: header.affectedRows, insertId: header.insertId };
}

function wrapConnection(conn: mysql.PoolConnection): Client {
  return {
    query: (sql, params) => run(conn, sql, params),
    release: () => conn.release(),
  };
}

export function createPool(url: string, max = 10): Pool {
  const pool = mysql.createPool({ ...options(url), connectionLimit: max, enableKeepAlive: true });
  // Cada conexión en UTC y en modo estricto, para que las fechas y los errores no dependan del servidor.
  pool.on('connection', (c) => {
    c.query("SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
  });
  return {
    query: (sql, params) => run(pool, sql, params),
    connect: async () => wrapConnection(await pool.getConnection()),
    end: () => pool.end(),
  };
}

export function createDb(pool: Pool): Db {
  return {
    pool,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('START TRANSACTION');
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

/** Error por índice único (ER_DUP_ENTRY). constraint es el nombre del índice. */
export const isUniqueViolation = (e: unknown, constraint?: string) => {
  const err = e as { code?: string; message?: string };
  if (err?.code !== 'ER_DUP_ENTRY') return false;
  if (!constraint) return true;
  const key = /for key '(?:[^'.]*\.)?([^']+)'/.exec(err.message ?? '')?.[1];
  return key === constraint;
};
