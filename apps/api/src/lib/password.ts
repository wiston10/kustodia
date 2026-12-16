import bcrypt from 'bcryptjs';

// Hash válido para comparar cuando el usuario no existe y así no revelar, por tiempo
// de respuesta, qué usuarios están registrados.
const DUMMY_HASH = bcrypt.hashSync('usuario-inexistente', 10);

export async function hashPassword(plain: string, rounds: number): Promise<string> {
  return bcrypt.hash(plain, rounds);
}

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  const ok = await bcrypt.compare(plain, hash || DUMMY_HASH);
  return Boolean(hash) && ok;
}

/** Reglas mínimas para contraseñas nuevas. Devuelve el motivo si no cumple. */
export function passwordPolicyError(plain: string): string | null {
  if (plain.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[A-Za-z]/.test(plain) || !/\d/.test(plain)) return 'La contraseña debe combinar letras y números.';
  return null;
}
