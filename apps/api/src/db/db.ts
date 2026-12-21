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

/** Columnas JSON: MariaDB las entrega como texto y aquí se convierten en objetos. */
const JSON_COLUMNS = new Set([
  'policy', 'notify', 'portal', 'location', 'branding', 'privacy', 'data', 'payload', 'events', 'transports',
  'photos', 'photos_out', 'photos_in', 'damages', 'params', 'items', 'value', 'old_values', 'new_values',
]);

const options = (url: string): mysql.PoolOptions => ({
  uri: url,
  timezone: 'Z',
  dateStrings: ['DATE'],
  supportBigNumbers: true,
  decimalNumbers: true,
  bigNumberStrings: false,
  multipleStatements: false,
  charset: 'utf8mb4_unicode_ci',
  typeCast(field, next) {
    // Ids de AUTO_INCREMENT como texto, como los demás ids
    if (field.type === 'LONGLONG' && field.name === 'id') return field.string();
    // BOOLEAN y las expresiones de verdadero o falso (x IS NULL, EXISTS…) llegan como enteros de un dígito
    if (field.length === 1 && ['TINY', 'SHORT', 'LONG', 'LONGLONG', 'INT24'].includes(field.type)) {
      const v = field.string();
      return v === null ? null : v === '1';
    }
    // MariaDB guarda JSON como LONGTEXT: llega como BLOB. Un VARCHAR con el mismo nombre (assets.location) es texto normal.
    if (JSON_COLUMNS.has(field.name) && (field.type === 'BLOB' || field.type === 'JSON')) {
      const v = field.string('utf8');
      return v === null ? null : JSON.parse(v);
    }
    return next();
  },
});

/**
 * Convierte $1…$n en ? y ordena los valores; deja intacto lo que va entre comillas.
 * "x = ANY($n)" y "x <> ALL($n)" con una lista se vuelven "x IN (…)" y "x NOT IN (…)".
 */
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
    const list = /^(=|<>)\s*(ANY|ALL)\s*\(\$(\d+)\)/i.exec(sql.slice(i, i + 20));
    if (list) {
      const items = params[Number(list[3]) - 1];
      if (!Array.isArray(items)) throw new Error(`$${list[3]} debe ser una lista`);
      if (items.length) out.push(items);
      text += `${list[1] === '<>' ? 'NOT IN' : 'IN'} (${items.length ? '?' : 'NULL'})`;
      i += list[0].length - 1;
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

/** Objetos y listas se guardan como JSON. */
function value(v: unknown): unknown {
  if (v === undefined) return null;
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) return JSON.stringify(v);
  return v;
}

/** Índice de la palabra clave fuera de paréntesis y comillas, o -1. */
function topLevel(sql: string, word: string, from = 0): number {
  let depth = 0;
  let quote: string | null = null;
  const re = new RegExp(`^\\s${word}\\s`, 'i');
  for (let i = from; i < sql.length; i++) {
    const ch = sql[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && re.test(sql.slice(i, i + word.length + 2))) return i;
  }
  return -1;
}

const UPDATE_HEAD = /^\s*UPDATE\s+("?\w+"?)(\s+(?!SET\b)\w+)?\s+SET\s/i;

/**
 * MariaDB no tiene UPDATE … RETURNING: se bloquean las filas, se actualizan por id y se leen de nuevo.
 * Devuelve null si la consulta no es un UPDATE con RETURNING.
 */
async function updateReturning<R>(conn: mysql.PoolConnection, sql: string, params: unknown[] | undefined): Promise<QueryResult<R> | null> {
  const head = UPDATE_HEAD.exec(sql);
  if (!head) return null;
  const ret = topLevel(sql, 'RETURNING');
  if (ret < 0) return null;
  const where = topLevel(sql, 'WHERE');
  if (where < 0 || where > ret) throw new Error('UPDATE … RETURNING necesita WHERE');
  const table = head[1]!;
  const alias = head[2]?.trim() ?? '';
  const ref = alias || table;
  const cond = sql.slice(where, ret);
  const cols = sql.slice(ret).replace(/^\s*RETURNING\s/i, '');
  const sel = (q: string) => run<Record<string, unknown>>(conn, q, params);
  const ids = (await sel(`SELECT ${ref}.id FROM ${table} ${alias} ${cond} FOR UPDATE`)).rows.map((r) => r.id);
  if (!ids.length) return { rows: [], rowCount: 0 };
  const list = ids.map((id) => mysql.escape(String(id))).join(',');
  await sel(`${sql.slice(0, where)} WHERE ${ref}.id IN (${list})`);
  const rows = (await sel(`SELECT ${cols} FROM ${table} ${alias} WHERE ${ref}.id IN (${list})`)).rows as R[];
  return { rows, rowCount: rows.length };
}

async function run<R>(conn: mysql.Pool | mysql.PoolConnection, sql: string, params?: unknown[]): Promise<QueryResult<R>> {
  if (UPDATE_HEAD.test(sql) && topLevel(sql, 'RETURNING') >= 0) {
    if ('getConnection' in conn) {
      // Sin transacción abierta: una propia, para que leer y cambiar las filas sea atómico
      const c = await conn.getConnection();
      try {
        await c.query('START TRANSACTION');
        const out = (await updateReturning<R>(c, sql, params))!;
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }
    return (await updateReturning<R>(conn, sql, params))!;
  }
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
    c.query("SET time_zone = '+00:00', sql_mode = 'ANSI_QUOTES,PIPES_AS_CONCAT,STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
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
