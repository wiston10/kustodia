import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, PackageCheck, PackageOpen } from 'lucide-react';
import { DAMAGE_LABEL, DAMAGE_TYPES, parseCard, parseScan, type Branding, type DamageType, type DoorResult, type KioskAsset, type KioskPerson } from '@kustodia/shared';
import { PhotoInput, SignaturePad } from '../capture';
import { ApiError, kioskApi, kioskSession } from '../lib/api';
import { fmtDate } from '../lib/format';
import { useKeyboardScanner } from '../lib/keyboardScanner';
import { Alert, Button, Card, inputCls, useLoad } from '../ui';
import { useBranding } from '../lib/branding';
import { BrandMark } from './Branding';
import { CodeScanner } from './Scanner';

const IDLE_MS = 60_000;
const DONE_MS = 8_000;
const Big = ({ className = '', ...p }: React.ComponentProps<typeof Button>) => <Button className={`px-6 py-4 text-lg ${className}`} {...p} />;

/** Kiosco: /kiosco. La tablet se activa una vez con el enlace de Ajustes. */
export function KioskApp() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const token = location.hash.slice(1);
    if (token) {
      kioskSession.set(token);
      history.replaceState(null, '', location.pathname);
    }
    setActive(Boolean(kioskSession.token));
  }, []);
  if (!active) return <Notice text="Esta tablet no está activada. Crea un kiosco en Ajustes y abre aquí su enlace." />;
  return <KioskHome onRevoked={() => (kioskSession.clear(), setActive(false))} />;
}

const Notice = ({ text }: { text: string }) => (
  <main className="grid min-h-screen place-items-center p-6">
    <Card className="max-w-md text-center text-lg">{text}</Card>
  </main>
);

type Step = 'inicio' | 'pedir' | 'devolver';

function KioskHome({ onRevoked }: { onRevoked: () => void }) {
  const me = useLoad(() =>
    kioskApi<{ name: string; orgName: string; branding: Branding }>('/kiosk/me').catch((e) => {
      if (e instanceof ApiError && e.status === 401) onRevoked();
      throw e;
    })
  );
  useBranding(me.data?.branding);
  const [step, setStep] = useState<Step>('inicio');
  const home = useCallback(() => setStep('inicio'), []);

  // Si alguien se va a la mitad, la pantalla se limpia sola para la siguiente persona
  useEffect(() => {
    if (step === 'inicio') return;
    let t = window.setTimeout(home, IDLE_MS);
    const touch = () => {
      clearTimeout(t);
      t = window.setTimeout(home, IDLE_MS);
    };
    const events = ['pointerdown', 'keydown'];
    events.forEach((e) => window.addEventListener(e, touch));
    return () => {
      clearTimeout(t);
      events.forEach((e) => window.removeEventListener(e, touch));
    };
  }, [step, home]);

  if (me.error && !me.data) return <Notice text={`${me.error} Se vuelve a intentar al recargar.`} />;
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold"><BrandMark branding={me.data?.branding} fallback={me.data?.orgName ?? ''} /></h1>
        {step !== 'inicio' && <Big variant="ghost" onClick={home}><ArrowLeft size={22} /> Inicio</Big>}
      </header>
      {step === 'inicio' && (
        <div className="grid flex-1 content-center gap-6 sm:grid-cols-2">
          {([['pedir', 'Pedir prestado', PackageOpen], ['devolver', 'Devolver', PackageCheck]] as const).map(([k, label, Icon]) => (
            <button key={k} onClick={() => setStep(k)} className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white p-12 text-2xl font-bold shadow-sm hover:border-brand-600">
              <Icon size={72} className="text-brand-700" /> {label}
            </button>
          ))}
        </div>
      )}
      {step === 'pedir' && <Borrow onEnd={home} />}
      {step === 'devolver' && <GiveBack onEnd={home} />}
    </main>
  );
}

/** Cámara, lector USB y teclado para leer un solo código. */
function ReadCode({ title, hint, onRead, error }: { title: string; hint: string; onRead: (text: string, bytes?: Uint8Array) => void; error: string | null }) {
  const [typed, setTyped] = useState('');
  useKeyboardScanner((t) => onRead(t));
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <CodeScanner onCode={onRead} />
      <div className="space-y-4">
        <h2 className="text-2xl font-bold">{title}</h2>
        <p className="text-lg text-slate-600">{hint}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) onRead(typed.trim());
            setTyped('');
          }}
        >
          <input className={`${inputCls} py-4 text-lg`} aria-label="Escribir el código" placeholder="O escríbelo aquí" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Big>Seguir</Big>
        </form>
        {error && <Alert>{error}</Alert>}
      </div>
    </div>
  );
}

interface DoneInfo {
  title: string;
  detail?: string;
  /** Si el activo vive en un locker. */
  door?: DoorResult | null;
  loanId?: string;
}
function Done({ title, detail, door, loanId, onEnd, onMore, more }: DoneInfo & { onEnd: () => void; onMore?: () => void; more?: string }) {
  const end = useRef(onEnd);
  end.current = onEnd;
  const [opened, setOpened] = useState(door?.opened ?? true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Con la puerta cerrada se deja más tiempo para reintentar o pedir ayuda
    const t = setTimeout(() => end.current(), opened ? (door ? DONE_MS * 2 : DONE_MS) : IDLE_MS);
    return () => clearTimeout(t);
  }, [opened, door]);
  const retry = () =>
    kioskApi<DoorResult>('/kiosk/open', { body: { loanId } }).then((r) => (setOpened(r.opened), setError(r.opened ? null : 'Sigue sin abrir. Pide ayuda al personal.')), (e) => setError((e as Error).message));
  if (door && !opened)
    return (
      <div className="grid flex-1 content-center justify-items-center gap-4 text-center" role="alert">
        <h2 className="text-3xl font-bold">La puerta {door.door} no abrió</h2>
        <p className="max-w-lg text-xl text-slate-600">{error ?? `El registro quedó hecho, pero el locker ${door.locker} no respondió.`}</p>
        <div className="flex gap-3">
          <Big onClick={retry}>Intentar de nuevo</Big>
          <Big variant="ghost" onClick={onEnd}>Terminar</Big>
        </div>
      </div>
    );
  return (
    <div className="grid flex-1 content-center justify-items-center gap-4 text-center" role="status">
      <CheckCircle2 size={96} className="text-emerald-600" />
      <h2 className="text-3xl font-bold">{title}</h2>
      {door && <p className="text-2xl font-bold text-brand-700">Puerta {door.door} abierta. Ciérrala al terminar.</p>}
      {detail && <p className="max-w-lg text-xl text-slate-600">{detail}</p>}
      <div className="flex gap-3">
        {onMore && <Big variant="secondary" onClick={onMore}>{more}</Big>}
        <Big onClick={onEnd}>Terminar</Big>
      </div>
    </div>
  );
}

const codeOf = (text: string, kind: 'activo' | 'prestatario') => {
  const s = parseScan(text);
  return s && (s.kind === kind || s.kind === 'desconocido') ? s.code : null;
};

function Borrow({ onEnd }: { onEnd: () => void }) {
  const [person, setPerson] = useState<KioskPerson | null>(null);
  const [asset, setAsset] = useState<KioskAsset | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [personPhoto, setPersonPhoto] = useState<string[]>([]);
  const [signature, setSignature] = useState('');
  const [needsApproval, setNeedsApproval] = useState(false);
  const [done, setDone] = useState<DoneInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  /** Una lectura a la vez: la cámara puede repetir el código mientras responde el servidor. */
  async function run(fn: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setNeedsApproval(e instanceof ApiError && e.code === 'APPROVAL_REQUIRED');
      setError((e as Error).message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const readPerson = (text: string, bytes?: Uint8Array) =>
    run(async () => {
      const card = parseCard(text, bytes);
      if (!card || parseScan(text)?.kind === 'activo') throw new Error('Ese no es un carnet. Muestra primero tu carnet.');
      setPerson(await kioskApi<KioskPerson>('/kiosk/identify', { body: { code: card.code } }));
    });
  const readAsset = (text: string) =>
    run(async () => {
      const code = codeOf(text, 'activo');
      if (!code) return;
      const a = await kioskApi<KioskAsset>(`/kiosk/assets/${encodeURIComponent(code)}`);
      if (a.status !== 'disponible') throw new Error(`${a.name} no está disponible. Elige otro o pide ayuda.`);
      setNeedsApproval(false);
      setAsset(a);
    });
  const confirm = () =>
    run(async () => {
      const r = await kioskApi<{ id: string; door: DoorResult | null; assetName: string; dueAt: string }>('/kiosk/checkout', {
        body: { assetCode: asset!.code, borrowerCode: person!.code, photos, ...(signature ? { signature } : {}), ...(personPhoto[0] ? { personPhoto: personPhoto[0] } : {}) },
      });
      setDone({ title: `Llévate ${r.assetName}`, detail: `Devuélvelo a más tardar el ${fmtDate(r.dueAt)}`, door: r.door, loanId: r.id });
    });
  const ask = () =>
    run(async () => {
      await kioskApi('/kiosk/requests', { body: { assetCode: asset!.code, borrowerCode: person!.code } });
      setDone({ title: 'Solicitud enviada', detail: 'Cuando la aprueben, vuelve a este kiosco y retíralo.' });
    });
  const another = () => {
    setAsset(null);
    setPhotos([]);
    setPersonPhoto([]);
    setSignature('');
    setDone(null);
  };

  if (done) return <Done {...done} onEnd={onEnd} onMore={another} more="Pedir otro" />;
  if (!person) return <ReadCode title="Muestra tu carnet" hint="Pon el código de barras o QR frente a la cámara, o usa el lector." onRead={readPerson} error={error} />;
  if (person.blocked)
    return (
      <div className="grid flex-1 content-center justify-items-center gap-4 text-center">
        <h2 className="text-3xl font-bold">Hola, {person.shortName}</h2>
        <p className="text-xl text-slate-600">Por ahora no puedes recibir préstamos. Habla con el personal.</p>
        <Big onClick={onEnd}>Terminar</Big>
      </div>
    );
  if (!asset) return <ReadCode key="activo" title={`Hola, ${person.shortName}`} hint="Ahora muestra el código de lo que te llevas." onRead={readAsset} error={error} />;

  const missing = (asset.requiresPhotos && !photos.length) || (asset.requiresPersonPhoto && !personPhoto.length) || (asset.requiresSignature && !signature);
  return (
    <Card className="space-y-5 p-6 text-lg">
      <h2 className="text-2xl font-bold">{asset.name}</h2>
      {asset.requiresPhotos && <PhotoInput photos={photos} onChange={setPhotos} label="Foto de cómo está" />}
      {asset.requiresPersonPhoto && <PhotoInput photos={personPhoto} onChange={setPersonPhoto} label="Foto tuya, para confirmar quién recoge" max={1} />}
      {asset.requiresSignature && <SignaturePad value={signature} onChange={setSignature} />}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-3">
        {needsApproval ? <Big disabled={busy} onClick={ask}>Pedir visto bueno</Big> : <Big disabled={busy || missing} onClick={confirm}>Me lo llevo</Big>}
        <Big variant="ghost" onClick={another}>Elegir otro</Big>
      </div>
    </Card>
  );
}

function GiveBack({ onEnd }: { onEnd: () => void }) {
  const [asset, setAsset] = useState<KioskAsset | null>(null);
  const [damaged, setDamaged] = useState(false);
  const [damages, setDamages] = useState<DamageType[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [done, setDone] = useState<DoneInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function read(text: string) {
    const code = codeOf(text, 'activo');
    if (!code || busy) return;
    setBusy(true);
    try {
      const a = await kioskApi<KioskAsset>(`/kiosk/assets/${encodeURIComponent(code)}`);
      if (a.status !== 'prestado') throw new Error(`${a.name} no aparece como prestado. Pide ayuda al personal.`);
      setError(null);
      setAsset(a);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await kioskApi<{ id: string; door: DoorResult | null; assetName: string; late: boolean; blockedUntil: string | null }>('/kiosk/return', { body: { assetCode: asset!.code, damages, photos } });
      setDone({
        title: `Recibimos ${r.assetName}`,
        door: r.door,
        loanId: r.id,
        detail: r.late ? `Llegó tarde: podrás pedir de nuevo desde el ${fmtDate(r.blockedUntil)}.` : r.door ? 'Déjalo adentro y cierra la puerta. ¡Gracias!' : 'Déjalo en su lugar. ¡Gracias!',
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const another = () => {
    setAsset(null);
    setDamaged(false);
    setDamages([]);
    setPhotos([]);
    setDone(null);
  };
  if (done) return <Done {...done} onEnd={onEnd} onMore={another} more="Devolver otro" />;
  if (!asset) return <ReadCode title="¿Qué devuelves?" hint="Muestra el código del activo." onRead={read} error={error} />;
  return (
    <Card className="space-y-5 p-6 text-lg">
      <h2 className="text-2xl font-bold">{asset.name}</h2>
      {damaged && (
        <>
          <fieldset>
            <legend className="mb-2 font-medium">¿Qué le pasó?</legend>
            <div className="grid grid-cols-2 gap-3">
              {DAMAGE_TYPES.map((d) => (
                <label key={d} className="flex items-center gap-3">
                  <input type="checkbox" className="h-5 w-5" checked={damages.includes(d)} onChange={() => setDamages(damages.includes(d) ? damages.filter((x) => x !== d) : [...damages, d])} /> {DAMAGE_LABEL[d]}
                </label>
              ))}
            </div>
          </fieldset>
          <PhotoInput photos={photos} onChange={setPhotos} label="Foto del daño" />
        </>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Big disabled={busy || (damaged && !damages.length)} onClick={send}>{damaged ? 'Devolver con daño' : 'Devolver: está bien'}</Big>
        {!damaged && <Big variant="secondary" onClick={() => setDamaged(true)}>Tiene un daño</Big>}
        <Big variant="ghost" onClick={another}>Volver</Big>
      </div>
    </Card>
  );
}
