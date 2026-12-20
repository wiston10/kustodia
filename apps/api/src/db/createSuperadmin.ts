/**
 * Crea o actualiza un super admin de la plataforma. No hay cuentas por defecto.
 * Uso: SUPERADMIN_EMAIL=... SUPERADMIN_PASSWORD=... SUPERADMIN_NAME=... npm run superadmin
 * (también los lee del .env). En Docker: node dist/createSuperadmin.js
 */
import { createPool } from './db';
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

  const pool = createPool(url, 1);
  try {
    const hash = await hashPassword(password, 12);
    const updated = await pool.query('UPDATE platform_admins SET name = $2, password_hash = $3, is_active = TRUE WHERE email = $1', [email, name, hash]);
    if (!updated.rowCount) await pool.query('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)', [email, name, hash]);
    console.log(updated.rowCount ? `Super admin actualizado: ${email}` : `Super admin creado: ${email}`);
  } finally {
    await pool.end();
  }
}
