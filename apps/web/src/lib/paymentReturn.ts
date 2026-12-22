/** Lo que trae la pasarela al volver: /?pago=wompi&id=… o /?pago=stripe&session_id=… */
export function paymentReturn(search: string) {
  const q = new URLSearchParams(search);
  const kind = q.get('pago');
  return kind ? { kind, id: q.get('id') ?? q.get('session_id') } : null;
}
