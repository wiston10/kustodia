import type { Client } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import type { Ctx } from './context';
import { addEvent } from './events';

/** Corre la fecha de devolución de un préstamo abierto, si nadie más tiene reservado el activo. */
export async function renewLoan(c: Client, ctx: Ctx, clock: Clock, loanId: string, dueAt: Date) {
  const loan = (await c.query('SELECT * FROM loans WHERE id = $1 AND org_id = $2 FOR UPDATE', [loanId, ctx.orgId])).rows[0];
  if (!loan) throw new AppError('NOT_FOUND', 'Préstamo no encontrado.');
  if (loan.returned_at) throw new AppError('CONFLICT', 'Ese préstamo ya se devolvió.');
  if (dueAt <= new Date(loan.due_at) || dueAt <= clock.now()) throw new AppError('BAD_REQUEST', 'La nueva fecha debe ser posterior a la actual.');
  const taken = await c.query(
    `SELECT 1 FROM reservations WHERE asset_id = $1 AND status = 'activa' AND borrower_id <> $2 AND starts_at < $3 AND ends_at > $4`,
    [loan.asset_id, loan.borrower_id, dueAt, clock.now()]
  );
  if (taken.rowCount) throw new AppError('RESERVED', 'No se puede renovar: otra persona tiene reservado el activo en esas fechas.');
  await c.query('UPDATE loans SET due_at = $2, overdue_event_at = NULL WHERE id = $1', [loanId, dueAt]);
  // Los avisos ya enviados eran de la fecha anterior: con la nueva se vuelve a avisar.
  await c.query(`UPDATE notifications SET dedupe_key = dedupe_key || ':' || id WHERE loan_id = $1`, [loanId]);
  await c.query(`UPDATE notifications SET status = 'cancelado' WHERE loan_id = $1 AND status = 'pendiente'`, [loanId]);
  await addEvent(c, {
    orgId: ctx.orgId, assetId: loan.asset_id, type: 'RENOVADO', actorId: ctx.userId, borrowerId: loan.borrower_id, loanId, at: clock.now(),
    data: { vence: dueAt.toISOString(), antes: new Date(loan.due_at).toISOString() },
  });
}
