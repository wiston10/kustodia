import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Mail, Send, Sparkles } from 'lucide-react';
import { ANOMALY_KINDS, ANOMALY_RULE_TEXT, type Anomaly } from '@kustodia/shared';
import type { Route } from '../App';
import { api } from '../lib/api';
import { Alert, Badge, Button, Card, inputCls, PageHeader, useLoad } from '../ui';

interface Turn {
  role: 'user' | 'assistant';
  text: string;
}
interface State {
  available: boolean;
  enabled: boolean;
  usedToday: number;
  dailyLimit: number;
  weeklyDigest: boolean;
  /** false: el plan de la organización no incluye el asistente. */
  included: boolean;
}
const EXAMPLES = ['¿Hay algo fuera de lo normal?', '¿Qué está vencido?', '¿Qué portátiles hay disponibles?', '¿Qué préstamos tienen riesgo?', '¿Qué debería comprar?'];

/** Lo que las reglas encontraron fuera de lo normal, con un enlace a dónde revisarlo. */
function Anomalies({ go }: { go: (r: Route) => void }) {
  const a = useLoad(() => api<{ items: Anomaly[] }>('/assistant/anomalies'));
  const [rules, setRules] = useState(false);
  if (a.error) return <Alert>{a.error}</Alert>;
  if (!a.data) return null;
  return (
    <Card className="mx-auto mb-4 max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><AlertTriangle size={18} className="text-warning-700" /> Fuera de lo normal</h2>
        <Button variant="ghost" className="px-2 py-1 text-xs" aria-expanded={rules} onClick={() => setRules(!rules)}>{rules ? 'Ocultar reglas' : 'Qué se revisa'}</Button>
      </div>
      {a.data.items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-slate-600"><CheckCircle2 size={16} className="text-success-700" /> No hay nada fuera de lo normal.</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {a.data.items.map((x, i) => (
            <li key={i} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <Badge tone={x.severity === 'alta' ? 'danger' : 'warning'}>{x.severity === 'alta' ? 'Urgente' : 'Revisar'}</Badge> {x.title}
                </div>
                <p className="text-slate-600">{x.detail}</p>
              </div>
              <Button variant="secondary" className="px-3 py-1 text-xs" onClick={() => go(x.link)}>Ver</Button>
            </li>
          ))}
        </ul>
      )}
      {rules && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
          {ANOMALY_KINDS.map((k) => <li key={k}>{ANOMALY_RULE_TEXT[k]}</li>)}
        </ul>
      )}
    </Card>
  );
}

export function AssistantPage({ go }: { go: (r: Route) => void }) {
  const state = useLoad(() => api<State>('/assistant'));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Con llaves: en navegadores nuevos scrollIntoView devuelve una promesa y React la tomaría como limpieza
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: Turn[] = [...turns, { role: 'user', text: q }];
    setTurns(next);
    setText('');
    setBusy(true);
    setError(null);
    try {
      // Las últimas 11 alcanzan para seguir el hilo; siempre empieza por una pregunta
      const r = await api<{ text: string }>('/assistant/ask', { body: { turns: next.slice(-11) } });
      setTurns([...next, { role: 'assistant', text: r.text }]);
    } catch (e) {
      setError((e as Error).message);
      setTurns(turns);
      setText(q);
    } finally {
      setBusy(false);
    }
  }
  const ai = state.data?.available && state.data.enabled;
  return (
    <>
      <PageHeader title="Asistente" />
      {state.data?.included && <Anomalies go={go} />}
      <Card className="mx-auto flex max-w-3xl flex-col gap-4">
        {state.data && !state.data.included && (
          <Alert kind="info">El asistente no está incluido en el plan de tu organización. El dueño puede revisarlo en Ajustes → Plan.</Alert>
        )}
        {turns.length === 0 && state.data?.included !== false && (
          <div className="space-y-3 py-6 text-center">
            <Sparkles className="mx-auto text-brand-700" size={32} />
            <p className="text-slate-600">Pregunta por tus activos, préstamos o personas. Por ejemplo, ¿quién tiene el portátil 23?</p>
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => <Button key={e} variant="secondary" onClick={() => ask(e)}>{e}</Button>)}
            </div>
          </div>
        )}
        <div className="space-y-3" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} className={`flex ${t.role === 'user' ? 'justify-end' : ''}`}>
              <p className={`max-w-[85%] whitespace-pre-line rounded-2xl px-4 py-2 text-sm ${t.role === 'user' ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-900'}`}>{t.text}</p>
            </div>
          ))}
          {busy && <p className="text-sm text-slate-500">Buscando…</p>}
          <div ref={end} />
        </div>
        {error && <Alert>{error}</Alert>}
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), ask(text))}>
          <input className={inputCls} aria-label="Tu pregunta" placeholder="Escribe tu pregunta" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          <Button disabled={busy || !text.trim()} aria-label="Preguntar"><Send size={18} /></Button>
        </form>
        {state.data && (
          <p className="text-xs text-slate-500">
            {ai ? 'Responde una IA con los datos de tu organización. Puede equivocarse: confirma lo importante.' : 'Modo básico, sin IA: entiende preguntas sencillas. Un administrador puede encender la IA en Ajustes.'}
          </p>
        )}
      </Card>
    </>
  );
}

/** En Ajustes: encender la IA, con lo que implica. */
export function AssistantCard() {
  const s = useLoad(() => api<State>('/assistant'));
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ subject: string; body: string } | null>(null);
  if (!s.data) return null;
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Sparkles size={18} className="text-brand-700" /> Asistente con IA</h2>
      <label className="flex items-start gap-2">
        <input
          type="checkbox" className="mt-0.5" checked={s.data.enabled}
          onChange={(e) => api('/assistant', { method: 'PATCH', body: { enabled: e.target.checked } }).then(() => (setError(null), s.reload()), (err) => setError(err.message))}
        />
        <span>Usar inteligencia artificial para responder</span>
      </label>
      <p className="text-slate-600">
        Al preguntar se envían a Anthropic, una empresa de Estados Unidos, la pregunta y los datos necesarios: nombres de personas y activos, grupos y fechas. Nunca documentos, teléfonos, correos, firmas ni fotos. Cuéntalo en tu política de datos.
      </p>
      {s.data.available ? (
        <p className="text-slate-500">Hoy van {s.data.usedToday} de {s.data.dailyLimit} preguntas.</p>
      ) : (
        <Alert kind="info">El servidor todavía no tiene clave de IA, así que responde en modo básico.</Alert>
      )}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <label className="flex items-start gap-2">
          <input
            type="checkbox" className="mt-0.5" checked={s.data.weeklyDigest}
            onChange={(e) => api('/assistant', { method: 'PATCH', body: { weeklyDigest: e.target.checked } }).then(() => (setError(null), s.reload()), (err) => setError(err.message))}
          />
          <span><Mail size={14} className="mr-1 inline text-brand-700" aria-hidden />Mandar un resumen cada lunes por correo al dueño y los administradores</span>
        </label>
        <p className="text-slate-600">Préstamos, vencidos, incidencias, solicitudes, cada sede y lo que esté fuera de lo normal. Se arma sin IA: no sale nada a otra empresa.</p>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => (preview ? setPreview(null) : api<{ subject: string; body: string }>('/assistant/digest/preview').then(setPreview, (err) => setError(err.message)))}>
          {preview ? 'Ocultar ejemplo' : 'Ver cómo llega'}
        </Button>
        {preview && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs">
            <div className="font-semibold">{preview.subject}</div>
            <pre className="mt-1 font-sans whitespace-pre-wrap text-slate-700">{preview.body}</pre>
          </div>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}
