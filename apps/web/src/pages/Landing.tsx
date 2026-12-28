import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  ClipboardCheck,
  Fingerprint,
  GraduationCap,
  HardHat,
  HeartPulse,
  IdCard,
  KeyRound,
  Landmark,
  LockKeyhole,
  MapPin,
  Menu,
  Palette,
  PartyPopper,
  PenLine,
  QrCode,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Tablet,
  UserRound,
  WifiOff,
  Workflow,
  X,
} from 'lucide-react';
import { DEFAULT_PLAN_PRICES_COP, PLAN_LABEL, PLAN_ASSET_LIMITS, TRIAL_DAYS, type Plan, type PublicPlans } from '@kustodia/shared';
import { planIncludes } from '../lib/planContents';
import { api } from '../lib/api';
import { fmtCop } from '../lib/format';

const FALLBACK: PublicPlans = {
  plans: (Object.keys(PLAN_ASSET_LIMITS) as Plan[]).map((plan) => ({
    plan,
    label: PLAN_LABEL[plan],
    assetLimit: PLAN_ASSET_LIMITS[plan],
    priceCop: plan === 'gratis' ? 0 : DEFAULT_PLAN_PRICES_COP[plan],
  })),
  trialDays: TRIAL_DAYS,
  signupOpen: true,
  providers: [],
  apps: { ios: null, android: null },
};

/** Los que se pueden probar al registrarse (la API no abre prueba de Empresarial). */
const TRIAL_PLANS: Plan[] = ['basico', 'pro'];

const PLAN_PITCH: Record<Plan, string> = {
  gratis: 'Para empezar hoy, sin tarjeta.',
  basico: 'Para un área o una sede.',
  pro: 'Para varias sedes y equipos.',
  empresarial: 'Para operaciones grandes.',
};
const FEATURES = [
  { icon: QrCode, title: 'Presta en segundos', text: 'Escanea el QR del activo y el carnet de la persona. Listo: queda quién lo tiene, desde cuándo y hasta cuándo.' },
  { icon: IdCard, title: 'Lee carnets y cédulas', text: 'Con la cámara, con un lector USB o con una foto. Nada de digitar nombres ni documentos.' },
  { icon: WifiOff, title: 'Funciona sin internet', text: 'Sigue prestando en el sótano o en el campo. Todo se envía solo cuando vuelve la conexión.' },
  { icon: Bell, title: 'Avisa antes de que venza', text: 'Recordatorios por correo y WhatsApp, y bloqueo automático a quien no devuelve.' },
  { icon: CalendarClock, title: 'Reservas sin choques', text: 'Aparta equipos para una fecha y Kustodia evita que se presten dos veces.' },
  { icon: PenLine, title: 'Firma, fotos y daños', text: 'Firma en pantalla, fotos del estado al entregar y recibir, y mantenimiento con historial.' },
  { icon: Building2, title: 'Varias sedes', text: 'Cada sede con su inventario, su equipo y sus permisos, y todo junto en un panel.' },
  { icon: BarChart3, title: 'Informes y auditoría', text: 'Qué se presta más, quién se atrasa, cuánto vale tu inventario. Cada cambio queda registrado.' },
];

const SPOTLIGHT = [
  {
    icon: Sparkles,
    tag: 'Inteligencia',
    title: 'Pregúntale a tu inventario',
    text: '"¿Quién tiene el portátil 23?" "¿Qué se vence esta semana?" El asistente responde al instante, predice qué préstamos se van a atrasar y te sugiere qué comprar.',
    points: ['Predicción de retrasos y pérdidas', 'Sugerencia de compras', 'Respuestas en lenguaje natural'],
  },
  {
    icon: Tablet,
    tag: 'Autoservicio',
    title: 'Que la gente se atienda sola',
    text: 'Un kiosco en una tablet y lockers inteligentes que se abren con el carnet. Cada persona tiene su portal para ver lo que tiene, pedir activos y reportar daños.',
    points: ['Kiosco con carnet', 'Lockers que abren solos', 'Portal del prestatario'],
  },
  {
    icon: MapPin,
    tag: 'Seguridad y control',
    title: 'Sabes dónde está cada cosa',
    text: 'Dibuja zonas en el mapa y recibe un aviso cuando un activo sale de ellas. Conecta rastreadores GPS o Bluetooth y exige aprobación para los equipos caros.',
    points: ['Zonas con aviso de salida', 'Rastreadores GPS y Bluetooth', 'Aprobaciones y foto de quien recoge'],
  },
];

const SECTORS = [
  { icon: GraduationCap, name: 'Colegios y universidades', text: 'Portátiles, tabletas, laboratorios y libros.' },
  { icon: Landmark, name: 'Empresas', text: 'Equipos de TI, celulares, vehículos y llaves.' },
  { icon: HeartPulse, name: 'Salud', text: 'Equipos biomédicos y sillas de ruedas.' },
  { icon: HardHat, name: 'Obras y bodegas', text: 'Herramienta, maquinaria y elementos de protección.' },
  { icon: PartyPopper, name: 'Eventos y alquiler', text: 'Sonido, luces, mobiliario y disfraces.' },
  { icon: Building2, name: 'Municipios y conjuntos', text: 'Bibliotecas, salones comunales y coworkings.' },
];

const STEPS = [
  { icon: Boxes, title: 'Registra tus activos', text: 'Uno por uno o desde Excel. Kustodia imprime las etiquetas con QR.' },
  { icon: ScanLine, title: 'Escanea y presta', text: 'Desde el celular, la tablet o el computador, con o sin internet.' },
  { icon: ClipboardCheck, title: 'Recibe y controla', text: 'Avisos, informes y el historial completo de cada activo.' },
];

const FAQ = [
  { q: '¿Necesito comprar lectores o equipos especiales?', a: 'No. Basta con la cámara de un celular. Si ya tienes lectores de código de barras USB o Bluetooth, también funcionan.' },
  { q: '¿Qué pasa si se cae el internet?', a: 'Puedes seguir prestando y recibiendo. Las operaciones quedan guardadas en el equipo y se envían solas al volver la conexión.' },
  { q: '¿Cumple con la ley de protección de datos?', a: 'Trae las herramientas para la Ley 1581 de 2012: política de datos, autorizaciones, solicitudes con plazos, copia de datos y anonimización. Tu organización sigue siendo la responsable de usarlas bien.' },
  { q: '¿Puedo usar mi logo y mi dominio?', a: 'Sí. Pon tu nombre, logo y color. También puedes usar tu propio dominio, como prestamos.tuempresa.com.' },
  { q: '¿Cómo pago?', a: 'Con tarjeta o PSE, mes a mes. Puedes empezar gratis y cambiar de plan cuando quieras.' },
];

export function Landing() {
  const [offer, setOffer] = useState<PublicPlans>(FALLBACK);
  useEffect(() => {
    document.title = 'Kustodia · Préstamo y custodia de activos con QR';
    api<PublicPlans>('/public/plans').then(setOffer).catch(() => {});
  }, []);
  const signup = offer.signupOpen;

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Header signup={signup} />
      <Hero signup={signup} trialDays={offer.trialDays} />
      <Sectors />
      <Features />
      <Spotlight />
      <Steps />
      <Trust />
      <Pricing offer={offer} />
      <Download apps={offer.apps} />
      <Faq />
      <Cta signup={signup} />
      <Footer />
    </div>
  );
}

const NAV_LINKS = [
  { href: '#funciones', label: 'Funciones' },
  { href: '#sectores', label: 'Sectores' },
  { href: '#planes', label: 'Planes' },
  { href: '#app', label: 'App' },
];

function Header({ signup }: { signup: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-slate-950/80 backdrop-blur">
      <nav className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:px-6" aria-label="Principal">
        <a href="/" className="flex items-center gap-2 font-extrabold text-white">
          <img src="/icon.svg" alt="" className="h-8 w-8" /> Kustodia
        </a>
        <div className="hidden items-center gap-6 text-sm text-slate-300 md:flex">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="hover:text-white">{l.label}</a>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm font-semibold">
          <a href="/entrar" className="rounded-lg px-3 py-2 text-slate-200 hover:bg-white/10">Ingresar</a>
          {signup && <a href="/registro" className="hidden rounded-lg bg-turquesa-400 px-3 py-2 text-slate-950 hover:bg-turquesa-300 sm:inline-block">Probar gratis</a>}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls="menu-landing"
            aria-label={open ? 'Cerrar menú' : 'Abrir menú'}
            className="grid h-10 w-10 place-items-center rounded-lg text-slate-200 hover:bg-white/10 md:hidden"
          >
            {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
          </button>
        </div>
      </nav>
      {open && (
        <nav id="menu-landing" aria-label="Secciones" className="border-t border-white/10 bg-slate-950 px-4 py-3 md:hidden">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 font-medium text-slate-200 hover:bg-white/10">{l.label}</a>
          ))}
          {signup && <a href="/registro" className="mt-2 block rounded-lg bg-turquesa-400 px-3 py-3 text-center font-semibold text-slate-950 hover:bg-turquesa-300 sm:hidden">Probar gratis</a>}
        </nav>
      )}
    </header>
  );
}

function Hero({ signup, trialDays }: { signup: boolean; trialDays: number }) {
  return (
    <section className="relative overflow-hidden bg-slate-950 text-white">
      <div aria-hidden className="pointer-events-none absolute -left-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-turquesa-500/30 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-32 top-24 h-[28rem] w-[28rem] rounded-full bg-sky-500/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.08)_1px,transparent_1px)] [background-size:24px_24px]" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-14 md:grid-cols-2 md:px-6 md:pb-28 md:pt-20">
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-turquesa-400/30 bg-turquesa-400/10 px-3 py-1 text-xs font-semibold text-turquesa-200">
            <Sparkles size={14} /> Ahora con asistente de IA, lockers y app móvil
          </p>
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">
            Todo lo que prestas,{' '}
            <span className="bg-gradient-to-r from-turquesa-300 via-emerald-300 to-sky-300 bg-clip-text text-transparent">bajo control</span>.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-slate-300">
            Kustodia lleva el préstamo y la custodia de equipos, herramientas y llaves con un QR. Sabes quién tiene cada cosa, desde
            cuándo y dónde está, y la gente recibe el aviso antes de que venza.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {signup && (
              <a href="/registro" className="inline-flex items-center gap-2 rounded-xl bg-turquesa-400 px-5 py-3 font-semibold text-slate-950 shadow-lg shadow-turquesa-500/30 hover:bg-turquesa-300">
                Empieza gratis <ArrowRight size={18} />
              </a>
            )}
            <a href="#app" className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-5 py-3 font-semibold text-white hover:bg-white/10">
              Descarga la app
            </a>
          </div>
          <p className="mt-4 text-sm text-slate-400">Plan gratis para siempre · {trialDays} días de prueba en Básico y Pro · Sin tarjeta</p>
        </div>
        <PhoneMock />
      </div>
    </section>
  );
}

function PhoneMock() {
  const rows = [
    { name: 'Portátil Dell 23', who: 'Ana Pérez · vence hoy', tone: 'bg-amber-400' },
    { name: 'Taladro Bosch 07', who: 'Obra Norte · 2 días', tone: 'bg-emerald-400' },
    { name: 'Proyector Epson', who: 'Sala 4 · reservado', tone: 'bg-sky-400' },
    { name: 'Llave bodega B', who: 'Disponible', tone: 'bg-slate-300' },
  ];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-sm">
      <div className="absolute -inset-6 rounded-[3rem] bg-gradient-to-br from-turquesa-400/30 to-sky-400/10 blur-2xl" />
      <div className="relative rounded-[2.6rem] border border-white/15 bg-slate-900 p-3 shadow-2xl">
        <div className="mx-auto mb-2 h-5 w-24 rounded-full bg-black" />
        <div className="space-y-3 rounded-[2rem] bg-slate-50 p-4 text-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">Panel</span>
            <span className="rounded-full bg-turquesa-100 px-2 py-0.5 text-[10px] font-semibold text-turquesa-800">En línea</span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ['128', 'Disponibles', 'text-emerald-700'],
              ['42', 'Prestados', 'text-sky-700'],
              ['3', 'Vencidos', 'text-amber-700'],
            ].map(([n, l, c]) => (
              <div key={l} className="rounded-xl bg-white p-2 shadow-sm">
                <div className={`text-xl font-extrabold ${c}`}>{n}</div>
                <div className="text-[10px] text-slate-500">{l}</div>
              </div>
            ))}
          </div>
          <div className="rounded-xl bg-gradient-to-br from-turquesa-600 to-turquesa-800 p-4 text-white">
            <div className="flex items-center gap-2 text-xs font-semibold"><ScanLine size={14} /> Escanear</div>
            <div className="mt-3 grid h-24 place-items-center rounded-lg border-2 border-dashed border-white/40">
              <QrCode size={48} className="opacity-90" />
            </div>
          </div>
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.name} className="flex items-center gap-3 rounded-xl bg-white p-2.5 shadow-sm">
                <span className={`h-2.5 w-2.5 rounded-full ${r.tone}`} />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold">{r.name}</div>
                  <div className="truncate text-[10px] text-slate-500">{r.who}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="absolute -bottom-9 -left-4 hidden rounded-2xl bg-white p-3 text-slate-900 shadow-xl sm:block">
        <div className="flex items-center gap-2 text-xs font-semibold"><Bell size={14} className="text-turquesa-700" /> Aviso enviado</div>
        <div className="text-[10px] text-slate-500">WhatsApp a Ana Pérez</div>
      </div>
      <div className="absolute -right-4 -top-6 hidden rounded-2xl bg-white p-3 text-slate-900 shadow-xl sm:block">
        <div className="flex items-center gap-2 text-xs font-semibold"><LockKeyhole size={14} className="text-turquesa-700" /> Locker 3 abierto</div>
        <div className="text-[10px] text-slate-500">Con el carnet</div>
      </div>
    </div>
  );
}

function Section({ id, eyebrow, title, intro, children, dark = false }: { id?: string; eyebrow: string; title: string; intro?: string; children: ReactNode; dark?: boolean }) {
  return (
    <section id={id} className={`scroll-mt-16 ${dark ? 'bg-slate-950 text-white' : ''}`}>
      <div className="mx-auto max-w-6xl px-4 py-14 md:px-6 md:py-20">
        <div className="mx-auto mb-10 max-w-2xl md:mb-12 text-center">
          <p className={`text-sm font-semibold uppercase tracking-widest ${dark ? 'text-turquesa-300' : 'text-turquesa-700'}`}>{eyebrow}</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">{title}</h2>
          {intro && <p className={`mt-4 text-lg ${dark ? 'text-slate-300' : 'text-slate-600'}`}>{intro}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

function Sectors() {
  return (
    <Section id="sectores" eyebrow="Para quién" title="Hecho para quien presta todos los días" intro="Al crear tu cuenta eliges tu sector y Kustodia arranca con las categorías y reglas típicas.">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SECTORS.map(({ icon: Icon, name, text }) => (
          <div key={name} className="flex items-start gap-4 rounded-2xl border border-slate-200 p-5 transition hover:-translate-y-0.5 hover:shadow-lg">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-turquesa-50 text-turquesa-700"><Icon size={22} /></span>
            <div>
              <h3 className="font-bold">{name}</h3>
              <p className="text-sm text-slate-600">{text}</p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Features() {
  return (
    <section id="funciones" className="scroll-mt-16 bg-slate-50">
      <div className="mx-auto max-w-6xl px-4 py-14 md:px-6 md:py-20">
        <div className="mx-auto mb-10 max-w-2xl md:mb-12 text-center">
          <p className="text-sm font-semibold uppercase tracking-widest text-turquesa-700">Funciones</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Adiós al cuaderno y a la hoja de cálculo</h2>
          <p className="mt-4 text-lg text-slate-600">Todo lo que necesitas para prestar, recibir y no perder nada.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-turquesa-500 to-turquesa-700 text-white shadow-md shadow-turquesa-600/30"><Icon size={22} /></span>
              <h3 className="mt-4 font-bold">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Spotlight() {
  return (
    <Section eyebrow="Lo nuevo" title="Más que un registro de préstamos" dark>
      <div className="grid gap-6 lg:grid-cols-3">
        {SPOTLIGHT.map(({ icon: Icon, tag, title, text, points }) => (
          <div key={tag} className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-white/10 to-white/[0.02] p-7">
            <div aria-hidden className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-turquesa-400/20 blur-2xl" />
            <span className="inline-flex items-center gap-2 rounded-full bg-turquesa-400/15 px-3 py-1 text-xs font-semibold text-turquesa-200"><Icon size={14} /> {tag}</span>
            <h3 className="mt-4 text-xl font-bold">{title}</h3>
            <p className="mt-2 text-sm text-slate-300">{text}</p>
            <ul className="mt-5 space-y-2 text-sm">
              {points.map((p) => (
                <li key={p} className="flex items-center gap-2"><Check size={16} className="text-turquesa-300" /> {p}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Steps() {
  return (
    <Section eyebrow="Cómo funciona" title="Listo en una tarde">
      <ol className="grid gap-6 md:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="relative rounded-2xl border border-slate-200 p-6">
            <span className="absolute -top-4 left-6 grid h-8 w-8 place-items-center rounded-full bg-slate-950 text-sm font-bold text-white">{i + 1}</span>
            <Icon size={28} className="text-turquesa-700" />
            <h3 className="mt-3 font-bold">{title}</h3>
            <p className="mt-1 text-sm text-slate-600">{text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Trust() {
  const items = [
    { icon: ShieldCheck, title: 'Habeas Data', text: 'Política, autorizaciones, solicitudes con plazos y anonimización, según la Ley 1581 de 2012.' },
    { icon: Fingerprint, title: 'Ingreso seguro', text: 'Face ID o huella, y clave dinámica para entrar desde otro equipo.' },
    { icon: Palette, title: 'Con tu marca', text: 'Tu logo, tu color y tu dominio en la app, el portal y el kiosco.' },
    { icon: Workflow, title: 'Se conecta', text: 'API abierta y webhooks para tu software de nómina, inventario o ERP.' },
  ];
  return (
    <section className="bg-gradient-to-br from-turquesa-50 via-white to-sky-50">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-[1fr_1.4fr] md:px-6 md:py-20">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-turquesa-700">Confianza</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Tus datos y los de tu gente, protegidos</h2>
          <p className="mt-4 text-lg text-slate-600">Cada cambio queda en un registro de auditoría: quién lo hizo, qué cambió y cuándo.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl bg-white/80 p-5 shadow-sm ring-1 ring-slate-200">
              <Icon size={24} className="text-turquesa-700" />
              <h3 className="mt-3 font-bold">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Pricing({ offer }: { offer: PublicPlans }) {
  return (
    <Section id="planes" eyebrow="Planes" title="Precios claros, en pesos" intro={`Empieza gratis y sube cuando lo necesites: cada plan suma secciones y capacidad. Básico y Pro traen ${offer.trialDays} días de prueba con todo lo del plan.`}>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {offer.plans.map((p) => {
          const featured = p.plan === 'pro';
          return (
            <div key={p.plan} className={`relative flex flex-col rounded-3xl p-6 ${featured ? 'bg-slate-950 text-white shadow-2xl shadow-turquesa-900/30 ring-2 ring-turquesa-400' : 'border border-slate-200'}`}>
              {featured && <span className="absolute -top-3 left-6 rounded-full bg-turquesa-400 px-3 py-0.5 text-xs font-bold text-slate-950">Recomendado</span>}
              <h3 className="text-lg font-bold">{p.label}</h3>
              <p className={`text-sm ${featured ? 'text-slate-300' : 'text-slate-600'}`}>{PLAN_PITCH[p.plan]}</p>
              <p className="mt-5 whitespace-nowrap">
                <span className="text-4xl font-extrabold lg:text-3xl xl:text-4xl">{fmtCop(p.priceCop)}</span>
                <span className={`text-sm ${featured ? 'text-slate-400' : 'text-slate-500'}`}> /mes</span>
              </p>
              <PlanContents plan={p.plan} assetLimit={p.assetLimit} featured={featured} />
              {offer.signupOpen && (
                <a href={TRIAL_PLANS.includes(p.plan) ? `/registro?plan=${p.plan}` : '/registro'} className={`mt-6 rounded-xl px-4 py-2.5 text-center font-semibold ${featured ? 'bg-turquesa-400 text-slate-950 hover:bg-turquesa-300' : 'bg-slate-100 hover:bg-slate-200'}`}>
                  {TRIAL_PLANS.includes(p.plan) ? `Probar ${offer.trialDays} días gratis` : 'Crear cuenta'}
                </a>
              )}
              {offer.signupOpen && p.plan === 'empresarial' && <p className="mt-2 text-center text-xs text-slate-500">Creas la cuenta gratis y subes a Empresarial desde Ajustes.</p>}
            </div>
          );
        })}
      </div>
      <p className="mt-6 text-center text-sm text-slate-500">Pagos con tarjeta o PSE. Precios en pesos colombianos.</p>
    </Section>
  );
}

function PlanContents({ plan, assetLimit, featured }: { plan: Plan; assetLimit: number; featured: boolean }) {
  const { heading, opens, limits } = planIncludes(plan);
  const muted = featured ? 'text-slate-300' : 'text-slate-600';
  return (
    <div className="mt-5 flex-1 space-y-4 text-sm">
      <ul className="space-y-1.5">
        <li className="flex items-center gap-2 font-semibold"><Check size={16} className="shrink-0 text-turquesa-500" aria-hidden /> Hasta {assetLimit.toLocaleString('es-CO')} activos</li>
        {limits.map((x) => (
          <li key={x} className="flex items-center gap-2"><Check size={16} className="shrink-0 text-turquesa-500" aria-hidden /> {x}</li>
        ))}
      </ul>
      <div>
        <p className={`mb-1.5 text-xs font-semibold uppercase tracking-wide ${muted}`}>{heading}</p>
        <ul className="space-y-1.5">
          {opens.map((x) => (
            <li key={x} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-turquesa-500" aria-hidden /> {x}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** APK firmado que se publica con la web (mobile/android-twa). */
const APK_URL = '/descargas/kustodia.apk';

/** Botón de tienda. Mientras la app no esté en la tienda, Android baja el APK y iPhone lleva a los pasos de instalación. */
function StoreButton({ href, store }: { href: string | null | undefined; store: 'ios' | 'android' }) {
  const target = href ?? (store === 'ios' ? '#instalar-iphone' : APK_URL);
  const label =
    store === 'ios'
      ? href ? { small: 'Descárgala en', big: 'App Store' } : { small: 'Instálala en tu', big: 'iPhone' }
      : href ? { small: 'Disponible en', big: 'Google Play' } : { small: 'Descargar para', big: 'Android (APK)' };
  const icon =
    store === 'ios' ? (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
        <path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.53 2.66-.39 6.6 1.1 8.76.73 1.05 1.6 2.24 2.74 2.2 1.1-.05 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.4 1.2-2.46-.03-.01-2.28-.88-2.3-3.53zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.07 1.96-.49 2.56-1.21z" />
      </svg>
    ) : (
      <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden>
        <path fill="#34A853" d="M3.6 2.3 13.4 12l-9.8 9.7c-.4-.2-.6-.6-.6-1.1V3.4c0-.5.2-.9.6-1.1z" />
        <path fill="#FBBC04" d="m16.8 15.4-3.4-3.4 3.4-3.4 3.8 2.2c1 .6 1 1.8 0 2.4z" />
        <path fill="#4285F4" d="M16.8 8.6 13.4 12 3.6 2.3c.3-.2.8-.2 1.2 0z" />
        <path fill="#EA4335" d="M16.8 15.4 4.8 22c-.4.2-.9.2-1.2-.3l9.8-9.7z" />
      </svg>
    );
  const body = (
    <>
      {icon}
      <span className="text-left leading-tight">
        <span className="block text-[11px] opacity-80">{label.small}</span>
        <span className="block text-lg font-semibold">{label.big}</span>
      </span>
    </>
  );
  const cls = 'inline-flex min-w-48 items-center gap-3 rounded-2xl border border-white/20 bg-black px-5 py-3 text-white';
  return (
    <a href={target} {...(href ? { target: '_blank', rel: 'noreferrer' } : {})} className={`${cls} transition hover:-translate-y-0.5 hover:border-white/40`}>{body}</a>
  );
}

function Download({ apps }: { apps: PublicPlans['apps'] }) {
  return (
    <section id="app" className="scroll-mt-16 bg-slate-950 text-white">
      <div className="relative mx-auto max-w-6xl overflow-hidden px-4 py-20 md:px-6">
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 h-80 w-80 -translate-x-1/2 rounded-full bg-turquesa-500/25 blur-3xl" />
        <div className="relative mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold uppercase tracking-widest text-turquesa-300">App móvil</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Tu inventario en el bolsillo</h2>
          <p className="mt-4 text-lg text-slate-300">
            Escanea con la cámara, presta sin internet y recibe los avisos en tu iPhone o tu Android.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <StoreButton href={apps?.ios} store="ios" />
            <StoreButton href={apps?.android} store="android" />
          </div>
          <div className="mt-8 grid gap-4 text-left text-sm text-slate-300 sm:grid-cols-2">
            {!apps?.ios && (
              <div id="instalar-iphone" className="scroll-mt-24 rounded-2xl border border-white/10 bg-white/5 p-5">
                <h3 className="font-semibold text-white">En iPhone y iPad</h3>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  <li>Abre esta página en <strong className="text-white">Safari</strong>.</li>
                  <li>Toca <strong className="text-white">Compartir</strong>, el cuadro con la flecha hacia arriba.</li>
                  <li>Elige <strong className="text-white">Agregar a inicio</strong> y confirma.</li>
                </ol>
              </div>
            )}
            {!apps?.android && (
              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <h3 className="font-semibold text-white">En Android</h3>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  <li>Descarga el APK y ábrelo.</li>
                  <li>Si el teléfono lo pide, permite instalar apps desde tu navegador.</li>
                  <li>Toca <strong className="text-white">Instalar</strong> y abre Kustodia.</li>
                </ol>
              </div>
            )}
          </div>
        </div>
        <div className="relative mt-12 grid gap-4 text-sm sm:grid-cols-3">
          {[
            { icon: ScanLine, t: 'Escáner de QR, códigos de barras y carnets' },
            { icon: WifiOff, t: 'Funciona sin conexión' },
            { icon: KeyRound, t: 'Entra con Face ID o huella' },
          ].map(({ icon: Icon, t }) => (
            <div key={t} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 p-4">
              <Icon size={20} className="shrink-0 text-turquesa-300" /> {t}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Faq() {
  return (
    <Section eyebrow="Preguntas" title="Lo que más nos preguntan">
      <div className="mx-auto max-w-3xl divide-y divide-slate-200 rounded-2xl border border-slate-200">
        {FAQ.map(({ q, a }) => (
          <details key={q} className="group p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
              {q}
              <ChevronDown size={18} className="shrink-0 text-slate-400 transition group-open:rotate-180" />
            </summary>
            <p className="mt-3 text-slate-600">{a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function Cta({ signup }: { signup: boolean }) {
  return (
    <section className="px-4 pb-20 md:px-6">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl bg-gradient-to-br from-turquesa-600 via-turquesa-700 to-slate-900 px-6 py-14 text-center text-white md:px-12">
        <div aria-hidden className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
        <h2 className="relative text-3xl font-extrabold tracking-tight md:text-4xl">Deja de perder equipos hoy mismo</h2>
        <p className="relative mx-auto mt-3 max-w-xl text-turquesa-50">Crea tu cuenta en un minuto y presta tu primer activo con el celular.</p>
        <div className="relative mt-8 flex flex-wrap justify-center gap-3">
          {signup && (
            <a href="/registro" className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 font-semibold text-turquesa-800 hover:bg-turquesa-50">
              Empieza gratis <ArrowRight size={18} />
            </a>
          )}
          <a href="/entrar" className="inline-flex items-center gap-2 rounded-xl border border-white/40 px-5 py-3 font-semibold hover:bg-white/10">
            <UserRound size={18} /> Ya tengo cuenta
          </a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-slate-200">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-8 text-sm text-slate-500 md:flex-row md:px-6">
        <span className="flex items-center gap-2"><img src="/icon.svg" alt="" className="h-6 w-6" /> Kustodia · Préstamo y custodia de activos</span>
        <span>© {new Date().getFullYear()} Kustodia</span>
      </div>
    </footer>
  );
}
