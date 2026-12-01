// WhatsApp Cloud API client (server only): POST /<phone-number-id>/messages with the system user token.
// API version pinned; WHATSAPP_API_VERSION can move it without a code change.
export class WaApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function sendWaMessage(phoneNumberId: string, payload: object): Promise<string> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!token) throw new WaApiError("WHATSAPP_TOKEN fehlt", 0);
  if (!/^\d{5,30}$/.test(phoneNumberId)) throw new WaApiError("WhatsApp: Phone-Number-ID ungültig", 0);
  const version = /^v\d{2}\.\d$/.test(process.env.WHATSAPP_API_VERSION ?? "") ? process.env.WHATSAPP_API_VERSION : "v23.0";
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } };
  if (!res.ok) throw new WaApiError(`WhatsApp ${res.status}: ${json.error?.code ?? ""} ${json.error?.message ?? ""}`.trim().slice(0, 300), res.status);
  const id = json.messages?.[0]?.id;
  if (!id) throw new WaApiError("WhatsApp: keine Nachrichten-ID erhalten", res.status);
  return id;
}
