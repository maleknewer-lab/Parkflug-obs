// Absolute address of this app (for links and QR codes in e-mails, and the website form snippet).
// PUBLIC_APP_URL (or AUTH_URL) when set; otherwise the host of the current request.
import { headers } from "next/headers";

export function appUrlFromEnv(env: Record<string, string | undefined>): string | null {
  for (const v of [env.PUBLIC_APP_URL, env.AUTH_URL]) {
    const s = v?.trim();
    if (s && /^https?:\/\/[^\s/]+/i.test(s)) return new URL(s).origin;
  }
  return null;
}

export async function appBaseUrl(): Promise<string | null> {
  const fromEnv = appUrlFromEnv(process.env);
  if (fromEnv) return fromEnv;
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host || !/^[A-Za-z0-9.:-]+$/.test(host)) return null;
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() === "http" || host.startsWith("localhost") ? "http" : "https";
    return `${proto}://${host}`;
  } catch {
    return null; // outside a request
  }
}
