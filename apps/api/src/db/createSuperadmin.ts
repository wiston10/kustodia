/**
 * Crea o actualiza un super admin de la plataforma. No hay cuentas por defecto.
 * Uso: SUPERADMIN_EMAIL=... SUPERADMIN_PASSWORD=... SUPERADMIN_NAME=... npm run superadmin
 * (también los lee del .env). En Docker: node dist/createSuperadmin.js
 */
import pg from 'pg';
import { hashPassword } from '../lib/password';

const isMain = process.argv[1] && /createSuperadmin\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  const url = process.env.DATABASE_URL;
  const email = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SUPERADMIN_PASSWORD ?? '';
  const name = process.env.SUPERADMIN_NAME?.trim() || 'Super admin';
  if (!url) throw new Error('Falta DATABASE_URL');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Falta SUPERADMIN_EMAIL o no es válido');
  if (password.length < 12) throw new Error('SUPERADMIN_PASSWORD debe tener al menos 12 caracteres');

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const hash = await hashPassword(password, 12);
    const { rows } = await client.query(
      `INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, is_active = true
       RETURNING (xmax = 0) AS created`,
      [email, name, hash]
    );
    console.log(rows[0].created ? `Super admin creado: ${email}` : `Super admin actualizado: ${email}`);
  } finally {
    await client.end();
  }
}
