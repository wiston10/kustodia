import nodemailer from 'nodemailer';
import type { Fetch } from './gateways';

/** Envío real por un canal. Si un canal no está configurado queda en null. */
export interface Messenger {
  /** true = no se envía nada: los avisos se registran como simulados. */
  simulated: boolean;
  email: ((m: { to: string; subject: string; text: string; html: string }) => Promise<void>) | null;
  whatsapp: ((m: { to: string; template: WhatsappTemplate; params: string[] }) => Promise<void>) | null;
  defaultCountry: string;
}
export type WhatsappTemplate = 'por_vencer' | 'vencido';

export interface MessengerConfig {
  simulated: boolean;
  smtp?: { host: string; port: number; secure: boolean; user?: string; pass?: string; from: string };
  whatsapp?: { token: string; phoneId: string; version: string; language: string; templates: Record<WhatsappTemplate, string> };
  defaultCountry: string;
}

export function createMessenger(cfg: MessengerConfig, doFetch: Fetch = fetch): Messenger {
  const { smtp, whatsapp: wa } = cfg;
  const transport = smtp
    ? nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        requireTLS: !smtp.secure && Boolean(smtp.user), // nunca mandar la clave sin cifrar
        ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
        connectionTimeout: 10_000,
        socketTimeout: 20_000,
      })
    : null;
  return {
    simulated: cfg.simulated,
    defaultCountry: cfg.defaultCountry,
    email: transport && smtp ? async (m) => void (await transport.sendMail({ from: smtp.from, ...m })) : null,
    // WhatsApp solo deja iniciar conversación con plantillas aprobadas en Meta; ver el README.
    whatsapp: wa
      ? async (m) => {
          const res = await doFetch(`https://graph.facebook.com/${wa.version}/${wa.phoneId}/messages`, {
            method: 'POST',
            headers: { authorization: `Bearer ${wa.token}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: m.to,
              type: 'template',
              template: {
                name: wa.templates[m.template],
                language: { code: wa.language },
                components: [{ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text })) }],
              },
            }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!res.ok) {
            const data: any = await res.json().catch(() => null);
            throw new Error(data?.error?.message ?? `WhatsApp respondió ${res.status}`);
          }
        }
      : null,
  };
}
