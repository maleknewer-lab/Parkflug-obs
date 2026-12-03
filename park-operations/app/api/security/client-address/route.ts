// Admin check for the rate-limit setup (S2, docs/test-plan.md §4): which client address the server sees for
// THIS request and which proxy headers arrived. Open it from your own device: "detected" must be your own
// public address. Then repeat with a forged header, e.g.
//   curl -H "X-Forwarded-For: 1.2.3.4" -H "X-Real-IP: 1.2.3.4" -H "CF-Connecting-IP: 1.2.3.4" -b <session cookie> …
// → "detected" must NOT become 1.2.3.4. Only the admin's own request is shown; nothing is stored.
import { clientAddressSetup, clientOf } from "@/lib/security/rate-limit";
import { requireApiRole } from "@/lib/session";

export const dynamic = "force-dynamic";

const SHOWN = ["x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip", "forwarded"] as const;

export async function GET(req: Request) {
  const user = await requireApiRole("admin");
  if (user instanceof Response) return user;
  const cfg = clientAddressSetup();
  return Response.json(
    {
      detected: clientOf(req),
      config: { CLIENT_IP_HEADER: cfg.header, TRUSTED_PROXY_HOPS: cfg.hops },
      headers: Object.fromEntries(SHOWN.map((n) => [n, req.headers.get(n)])),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
