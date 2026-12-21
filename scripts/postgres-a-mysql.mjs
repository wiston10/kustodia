#!/usr/bin/env node
/**
 * Pasa los datos de la base Postgres vieja de Kustodia a la nueva MySQL / MariaDB. Se usa una sola vez.
 *
 * 1. Exporta cada tabla de Postgres como JSON (no necesita el paquete pg):
 *      node scripts/postgres-a-mysql.mjs exportar <carpeta> <contenedor-postgres> <usuario> <base>
 *    p. ej. node scripts/postgres-a-mysql.mjs exportar ~/kustodia-respaldos/json kustodia_db kustodia kustodia
 * 2. Con la MySQL ya migrada (vacía, con las tablas creadas), carga esos archivos:
 *      DATABASE_URL=mysql://... node scripts/postgres-a-mysql.mjs importar <carpeta>
 *
 * Copia solo las columnas que existen en las dos bases y salta las calculadas por MySQL.
 * Las fechas se pasan a UTC, los JSONB y arreglos a JSON y los bytea a binario.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve('apps/api/package.json'));
const [mode, dir, ...rest] = process.argv.slice(2);
if (!dir || !['exportar', 'importar'].includes(mode)) {
  console.error('Uso: exportar <carpeta> <contenedor> <usuario> <base>  |  importar <carpeta>');
  process.exit(1);
}

if (mode === 'exportar') {
  const [container, user, db] = rest;
  if (!db) throw new Error('Faltan contenedor, usuario o base');
  mkdirSync(dir, { recursive: true });
  const psql = (sql) => execFileSync('docker', ['exec', container, 'psql', '-U', user, '-d', db, '-At', '-c', sql], { maxBuffer: 1 << 30 }).toString();
  const tables = psql("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations' ORDER BY 1").trim().split('\n').filter(Boolean);
  for (const t of tables) {
    const rows = psql(`SELECT row_to_json(x) FROM "${t}" x`).trim().split('\n').filter(Boolean);
    writeFileSync(path.join(dir, `${t}.jsonl`), rows.join('\n'));
    console.log(`${t}: ${rows.length}`);
  }
} else {
  const mysql = require('mysql2/promise');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const conn = await mysql.createConnection({ uri: url, timezone: 'Z', charset: 'utf8mb4_unicode_ci' });
  await conn.query("SET time_zone = '+00:00', FOREIGN_KEY_CHECKS = 0");
  const [cols] = await conn.query(
    `SELECT table_name AS t, column_name AS c, data_type AS type FROM information_schema.columns
      WHERE table_schema = DATABASE() AND extra NOT LIKE '%GENERATED%' AND column_name <> 'seq'`
  );
  const schema = new Map();
  for (const { t, c, type } of cols) schema.set(t, [...(schema.get(t) ?? []), { c, type }]);
  const convert = (v, type) => {
    if (v === null || v === undefined) return null;
    if (type === 'datetime') return new Date(v);
    if (type === 'blob' && typeof v === 'string' && v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex');
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
  };
  try {
    await conn.beginTransaction();
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
      const table = file.replace(/\.jsonl$/, '');
      const columns = schema.get(table);
      if (!columns) {
        console.log(`${table}: no existe en MySQL, se salta`);
        continue;
      }
      const rows = readFileSync(path.join(dir, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      if (!rows.length) continue;
      const use = columns.filter(({ c }) => c in rows[0]);
      for (let i = 0; i < rows.length; i += 200) {
        const values = rows.slice(i, i + 200).map((r) => use.map(({ c, type }) => convert(r[c], type)));
        await conn.query(`INSERT INTO \`${table}\` (${use.map(({ c }) => `\`${c}\``).join(', ')}) VALUES ?`, [values]);
      }
      console.log(`${table}: ${rows.length}`);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    await conn.end();
  }
}
