// WhatsApp Cloud API webhook (Phase 6.3). Meta settings → Webhook: callback URL
// <app>/api/whatsapp/webhook, verify token = WHATSAPP_VERIFY_TOKEN, field "messages".
// GET = Meta's verification handshake. POST = status events (sent / delivered / read / failed), checked
// with X-Hub-Signature-256 (WHATSAPP_APP_SECRET). Customer replies are not processed here: with
// Coexistence they arrive in the WhatsApp Business app as before.
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { nextStatus, parseWaStatuses, verifyWaSignature } from "@/lib/whatsapp/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!token) return new Response("WHATSAPP_VERIFY_TOKEN not configured", { status: 503 });
  const given = u.searchParams.get("hub.verify_token") ?? "";
  if (u.searchParams.get("hub.mode") !== "subscribe" || !same(given, token)) return new Response("forbidden", { status: 403 });
  return new Response(u.searchParams.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWaSignature(raw, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET?.trim())) {
    return new Response("invalid signature", { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return new Response("bad json", { status: 400 });
  }
  for (const s of parseWaStatuses(json)) {
    const msg = await db.message.findFirst({ where: { channel: "WHATSAPP", providerId: s.id }, select: { id: true, status: true } });
    if (!msg) continue;
    const status = nextStatus(msg.status, s.status);
    if (status !== msg.status) {
      await db.message.update({ where: { id: msg.id }, data: { status, ...(s.status === "failed" ? { error: s.error ?? "WhatsApp: nicht zugestellt" } : {}) } });
    }
  }
  return new Response("ok"); // always 200 for a valid call, otherwise Meta retries
}
