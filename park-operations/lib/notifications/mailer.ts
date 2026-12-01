// SMTP transport (nodemailer). Credentials only from the environment: SMTP_HOST, SMTP_PORT, SMTP_USER,
// SMTP_PASSWORD. Port 465 = TLS from the start, otherwise STARTTLS (IONOS: smtp.ionos.de, 587).
// Short timeouts, because sending runs inside requests (e.g. the Stripe webhook).
import nodemailer, { type Transporter } from "nodemailer";
import { smtpStatus } from "./rules";

let cached: { key: string; transport: Transporter } | null = null;

export function smtpReady(): boolean {
  return smtpStatus(process.env).ready;
}

export function mailTransport(): Transporter {
  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER!.trim();
  const key = `${host}:${port}:${user}`;
  if (cached?.key === key) return cached.transport;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass: process.env.SMTP_PASSWORD },
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 12_000,
  });
  cached = { key, transport };
  return transport;
}
