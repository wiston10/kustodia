import { useEffect, useState } from 'react';
import type { NotificationLog, NotifyChannel, NotifySettings } from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Bell, Lock } from 'lucide-react';
import { Alert, Button, Card, Field, inputCls, LockedButton, useLoad } from '../ui';
import { usePlan } from '../lib/plan';

type ChannelState = 'listo' | 'simulado' | 'sin_configurar';
interface Config {
  settings: NotifySettings;
  timezone: string;
  channels: Record<NotifyChannel, ChannelState>;
}

const CHANNEL = { email: 'Correo', whatsapp: 'WhatsApp' };
const STATUS = { pendiente: 'Pendiente', enviado: 'Enviado', simulado: 'Simulado', fallido: 'Falló', cancelado: 'No hizo falta' };
const ZONES = ['America/Bogota', 'America/Lima', 'America/Guayaquil', 'America/Mexico_City', 'America/Santiago', 'America/Argentina/Buenos_Aires', 'America/Caracas', 'Europe/Madrid'];

/** Avisos de vencimiento a quien tiene el activo. */
export function NotificationsCard() {
  const withWhatsapp = usePlan().has('avisos_whatsapp');
  const { data, error } = useLoad(() => api<Config>('/notifications/settings'));
  const log = useLoad(() => api<{ items: NotificationLog[] }>('/notifications?pageSize=20'));
  const [s, setS] = useState<(NotifySettings & { timezone: string }) | null>(null);
  const [phone, setPhone] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  useEffect(() => {
    if (data) setS({ ...data.settings, timezone: data.timezone });
  }, [data]);

  if (error) return <Card><Alert>{error}</Alert></Card>;
  if (!data || !s) return <Card className="text-sm text-slate-500">Cargando avisos…</Card>;

  async function save() {
    try {
      await api('/notifications/settings', { method: 'PATCH', body: s });
      setMsg({ kind: 'ok', text: 'Avisos guardados.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  async function test(channel: NotifyChannel) {
    try {
      const r = await api<NotificationLog>('/notifications/test', { body: { channel, ...(channel === 'whatsapp' ? { phone } : {}) } });
      setMsg(
        r.status === 'enviado'
          ? { kind: 'ok', text: `Mensaje de prueba enviado a ${r.recipient}.` }
          : r.status === 'simulado'
            ? { kind: 'info', text: `Prueba simulada para ${r.recipient}: el servidor está en modo simulado y no salió ningún mensaje.` }
            : { kind: 'error', text: r.error ?? 'No se pudo enviar.' }
      );
      log.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  const num = (k: 'hoursBefore' | 'overdueEveryDays' | 'maxOverdue') => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });
  const simulated = data.channels.email === 'simulado';

  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Bell size={18} className="text-brand-700" /> Avisos de vencimiento
      </h2>
      {simulated && <Alert kind="info">Modo simulado: los avisos se registran abajo, pero no sale ningún mensaje.</Alert>}
      {(['email', 'whatsapp'] as const).map((c) => {
        const locked = c === 'whatsapp' && !withWhatsapp;
        return (
          <label key={c} className={`flex items-center gap-2 ${locked ? 'text-ink-subtle' : ''}`}>
            {/* Sin el plan, WhatsApp no se puede encender (si quedó encendido de antes, no se envía) */}
            <input type="checkbox" checked={s[c] && !locked} disabled={locked} onChange={(e) => setS({ ...s, [c]: e.target.checked })} />
            Avisar por {CHANNEL[c].toLowerCase() === 'correo' ? 'correo' : 'WhatsApp'}
            {locked && <Lock size={12} aria-label="No incluido en tu plan" />}
            {!locked && data.channels[c] === 'sin_configurar' && <span className="text-xs text-amber-700">(falta configurarlo en el servidor)</span>}
          </label>
        );
      })}
      <div className="grid grid-cols-3 gap-3">
        <Field label="Horas antes">
          <input className={inputCls} type="number" min={1} max={168} value={s.hoursBefore} onChange={num('hoursBefore')} />
        </Field>
        <Field label="Insistir cada (días)">
          <input className={inputCls} type="number" min={1} max={30} value={s.overdueEveryDays} onChange={num('overdueEveryDays')} />
        </Field>
        <Field label="Máximo vencido">
          <input className={inputCls} type="number" min={0} max={10} value={s.maxOverdue} onChange={num('maxOverdue')} />
        </Field>
      </div>
      <Field label="Zona horaria">
        <select className={inputCls} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })}>
          {[...new Set([s.timezone, ...ZONES])].map((z) => <option key={z}>{z}</option>)}
        </select>
      </Field>
      <Button onClick={save}>Guardar avisos</Button>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        <Button variant="secondary" onClick={() => test('email')}>Probar en mi correo</Button>
        {withWhatsapp ? (
          <>
            <input className={`${inputCls} max-w-40`} aria-label="Celular para la prueba" placeholder="Celular" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Button variant="secondary" disabled={!phone} onClick={() => test('whatsapp')}>Probar WhatsApp</Button>
          </>
        ) : (
          <LockedButton feature="avisos_whatsapp" manage>
            Avisos por WhatsApp
          </LockedButton>
        )}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!!log.data?.items.length && (
        <details>
          <summary className="cursor-pointer font-medium">Últimos avisos</summary>
          <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto">
            {log.data.items.map((n) => (
              <li key={n.id} className="flex justify-between gap-2 py-1.5">
                <span>
                  {n.subject}
                  <span className="block text-xs text-slate-500">{CHANNEL[n.channel]} · {n.recipient} · {fmtDate(n.sentAt ?? n.createdAt)}</span>
                </span>
                <span className={`shrink-0 text-xs ${n.status === 'fallido' ? 'text-rose-700' : 'text-slate-500'}`} title={n.error ?? ''}>{STATUS[n.status]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
