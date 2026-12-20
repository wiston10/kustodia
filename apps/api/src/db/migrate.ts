/**
 * Aplica en orden los .sql de db/migrations que aún no estén en schema_migrations.
 * Uso: npm run migrate   (lee DATABASE_URL; MIGRATIONS_DIR opcional)
 *
 * MySQL confirma cada CREATE/ALTER al instante, así que un archivo que falla a medias no se deshace solo:
 * cada migración debe poder corregirse a mano. Los archivos *.opcional.sql pueden fallar (por ejemplo, un hosting
 * compartido que no deja crear triggers): se avisa y se siguen las demás.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';

export async function migrate(databaseUrl: string, dir: string, log: (m: string) => void = console.log) {
  const conn = await mysql.createConnection({ uri: databaseUrl, multipleStatements: true, timezone: 'Z', charset: 'utf8mb4_unicode_ci' });
  try {
    await conn.query("SET time_zone = '+00:00'");
    await conn.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(200) NOT NULL PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))'
    );
    const [rows] = await conn.query('SELECT name FROM schema_migrations');
    const done = new Set((rows as { name: string }[]).map((r) => r.name));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const name = file.replace(/\.sql$/, '');
      if (done.has(name)) continue;
      log(`==> aplicando ${file}`);
      try {
        await conn.query(await readFile(path.join(dir, file), 'utf8'));
      } catch (e) {
        if (!file.endsWith('.opcional.sql')) throw e;
        log(`    no se pudo aplicar (${(e as Error).message}); es opcional y se sigue sin ella`);
      }
      await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
    }
  } finally {
    await conn.end();
  }
}

const isMain = process.argv[1] && /migrate\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const dir = process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), '../../db/migrations');
  await migrate(url, dir);
  console.log('Migraciones al día.');
}
