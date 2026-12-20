import { useState } from 'react';
import { IdCard, Link2 } from 'lucide-react';
import { parseCard, type Borrower, type CardData } from '@kustodia/shared';
import { api, qs } from '../lib/api';
import { useKeyboardScanner } from '../lib/keyboardScanner';
import { findPerson, readCardPhoto, type CardPhoto, type FoundPerson } from '../lib/readCard';
import { Alert, Button, Card, Field, inputCls, useLoad } from '../ui';
import { CodeScanner } from './Scanner';

/** Toma o elige una foto del carnet y entrega lo que se pudo leer. */
export function CardPhotoButton({ onRead, label = 'Foto del carnet' }: { onRead: (r: CardPhoto) => void; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await readCardPhoto(file);
      if (!r.card.code && !r.card.fullName) setError('No pude leer el carnet. Acércalo, evita reflejos y vuelve a intentar, o escribe los datos.');
      else onRead(r);
    } catch (err) {
      setError((err as Error).message || 'No pude leer la foto.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <label className={`inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold focus-within:ring-2 ${busy ? 'opacity-60' : 'cursor-pointer hover:bg-slate-50'}`}>
        <IdCard size={16} /> {busy ? 'Leyendo el carnet…' : label}
        <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} onChange={pick} />
      </label>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </div>
  );
}

/** Registra a la persona con lo leído del carnet, o vincula el carnet a alguien que ya estaba registrado. */
export function PersonFromCard({ card, groupLabel, onDone, onCancel }: { card: CardData; groupLabel: string; onDone: (p: FoundPerson) => void; onCancel: () => void }) {
  const [f, setF] = useState({ code: card.code, fullName: card.fullName ?? '', groupName: card.groupName ?? '', email: '', phone: '' });
  const [cardCode, setCardCode] = useState(card.cardCode ?? card.code);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const toFound = (b: Borrower): FoundPerson => ({ id: b.id, code: b.code, fullName: b.fullName, blocked: !!b.blockedUntil, offline: false });

  async function run(call: () => Promise<Borrower>) {
    setBusy(true);
    setError(null);
    try {
      onDone(toFound(await call()));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries({ ...f, cardCode: cardCode !== f.code ? cardCode : '' }).filter(([, v]) => v));
    run(() => api<Borrower>('/borrowers', { body }));
  }

  function addPhoto(r: CardPhoto) {
    if (r.person) return onDone(r.person);
    const c = r.card;
    // Lo impreso reemplaza al número del código de barras, que pasa a ser el del carnet
    setF({ ...f, code: c.code && (f.code === cardCode || !f.code) ? c.code : f.code, fullName: f.fullName || (c.fullName ?? ''), groupName: f.groupName || (c.groupName ?? '') });
    if (!cardCode) setCardCode(c.cardCode ?? '');
  }

  return (
    <Card className="space-y-3 border-brand-600">
      <div>
        <h2 className="font-semibold">Persona nueva</h2>
        <p className="text-sm text-slate-600">{f.fullName ? 'Esto se leyó del carnet. Compáralo con el original antes de guardar.' : 'Este carnet no está registrado. Escribe los datos o toma una foto para leerlos.'}</p>
      </div>
      {cardCode && <p className="text-sm">Carnet leído: <strong>{cardCode}</strong></p>}
      <div className="flex flex-wrap gap-2">
        <CardPhotoButton onRead={addPhoto} label={f.fullName ? 'Leer otra foto' : 'Leer datos con una foto'} />
        {cardCode && (
          <Button type="button" variant="secondary" onClick={() => setLinking(!linking)}>
            <Link2 size={16} /> {linking ? 'Es una persona nueva' : 'Ya está registrada'}
          </Button>
        )}
      </div>
      {linking ? (
        <LinkPerson busy={busy} onPick={(b) => run(() => api<Borrower>(`/borrowers/${b.id}`, { method: 'PATCH', body: { cardCode } }))} />
      ) : (
        <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
          <Field label="Código o documento">
            <input className={inputCls} required maxLength={64} value={f.code} onChange={set('code')} />
          </Field>
          <Field label="Nombre completo">
            <input className={inputCls} required minLength={2} value={f.fullName} onChange={set('fullName')} />
          </Field>
          <Field label={groupLabel}>
            <input className={inputCls} value={f.groupName} onChange={set('groupName')} />
          </Field>
          <Field label="Correo">
            <input className={inputCls} type="email" value={f.email} onChange={set('email')} />
          </Field>
          <Field label="Teléfono">
            <input className={inputCls} value={f.phone} onChange={set('phone')} />
          </Field>
          <div className="flex items-end gap-2">
            <Button disabled={busy}>Guardar persona</Button>
            <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
          </div>
        </form>
      )}
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

function LinkPerson({ onPick, busy }: { onPick: (b: Borrower) => void; busy: boolean }) {
  const [search, setSearch] = useState('');
  const list = useLoad(() => (search.trim().length < 2 ? Promise.resolve({ items: [] }) : api<{ items: Borrower[] }>(`/borrowers${qs({ search: search.trim(), pageSize: 8 })}`)), [search]);
  return (
    <div>
      <Field label="¿De quién es este carnet?" hint="Queda vinculado y la próxima vez se reconoce al leerlo.">
        <input className={inputCls} autoFocus placeholder="Nombre o documento" value={search} onChange={(e) => setSearch(e.target.value)} />
      </Field>
      <ul className="mt-1 divide-y divide-slate-100">
        {list.data?.items.map((b) => (
          <li key={b.id}>
            <button type="button" disabled={busy} className="w-full px-2 py-2 text-left text-sm hover:bg-slate-50" onClick={() => onPick(b)}>
              <span className="font-medium">{b.fullName}</span> <span className="text-slate-500">{b.code}{b.cardCode ? ` · reemplaza el carnet ${b.cardCode}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {search.trim().length >= 2 && list.data?.items.length === 0 && <p className="mt-2 text-sm text-slate-500">Nadie coincide con esa búsqueda.</p>}
    </div>
  );
}

/** Panel "Leer carnet": encuentra a la persona o abre el registro con los datos leídos. */
export function CardReader({ groupLabel, onPerson, onClose }: { groupLabel: string; onPerson: (p: FoundPerson) => void; onClose: () => void }) {
  const [card, setCard] = useState<CardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onCode(text: string, bytes?: Uint8Array) {
    const c = parseCard(text, bytes);
    if (!c) return setError('Ese código no trae un número que sirva para identificar a la persona. Prueba con una foto del carnet.');
    setError(null);
    try {
      const person = await findPerson(c.code);
      if (person) onPerson(person);
      else setCard(c);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useKeyboardScanner((t) => onCode(t), !card);

  if (card) return <PersonFromCard card={card} groupLabel={groupLabel} onDone={onPerson} onCancel={onClose} />;
  return (
    <Card className="grid gap-4 md:grid-cols-2">
      <CodeScanner onCode={onCode} />
      <div className="space-y-3 text-sm text-slate-600">
        <p>Muestra a la cámara el código de barras o QR del carnet. También puedes usar un lector USB o Bluetooth sin tocar nada más.</p>
        <p>Si el carnet no tiene código, toma una foto y se leen el nombre y el documento. La foto no sale de este equipo ni se guarda.</p>
        <div className="flex flex-wrap items-start gap-2">
          <CardPhotoButton onRead={(r) => (r.person ? onPerson(r.person) : setCard(r.card))} />
          <Button type="button" variant="ghost" onClick={onClose}>Cerrar</Button>
        </div>
        {error && <Alert>{error}</Alert>}
      </div>
    </Card>
  );
}
