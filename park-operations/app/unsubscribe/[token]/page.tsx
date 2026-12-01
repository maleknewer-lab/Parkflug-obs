import { unsubscribeAction } from "@/app/actions/unsubscribe";
import { db } from "@/lib/db";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";
import { readUnsubscribeToken } from "@/lib/notifications/unsubscribe";

// Objection to advertising e-mails (UWG §7(3)), reached from the link in every such e-mail. The click
// alone changes nothing (mail programs open links to scan them): the customer confirms with a button.

export const metadata = { title: "E-Mails abbestellen" };
export const dynamic = "force-dynamic";

export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const { done } = await searchParams;
  let problem: string | null = null;
  let already = false;
  if (!(await hitClient("unsubscribe"))) problem = TOO_MANY;
  else {
    const id = readUnsubscribeToken(token, process.env.AUTH_SECRET);
    const c = id ? await db.customer.findUnique({ where: { id }, select: { emailOptOutAt: true } }) : null;
    if (!c) problem = "Dieser Link ist ungültig.";
    else already = c.emailOptOutAt !== null;
  }
  return (
    <main className="pub-wrap">
        <section className="pub-card">
          <h2>E-Mails abbestellen</h2>
          {problem ? (
            <div className="pub-error" role="alert">⚠ {problem}</div>
          ) : done === "1" || already ? (
            <p style={{ margin: 0 }}>✓ Sie erhalten von uns keine Werbe- und Bewertungs-E-Mails mehr. Nachrichten zu Ihren Buchungen (z. B. Bestätigung, Rechnung) bekommen Sie weiterhin.</p>
          ) : (
            <form action={unsubscribeAction} className="pub-card" style={{ padding: 0, border: 0, boxShadow: "none" }}>
              <input type="hidden" name="token" value={token} />
              <p style={{ margin: 0 }}>Möchten Sie keine Werbe- und Bewertungs-E-Mails mehr von uns erhalten? Nachrichten zu Ihren Buchungen bekommen Sie weiterhin.</p>
              <div className="pub-actions"><button className="pub-btn" type="submit">Ja, abbestellen</button></div>
            </form>
          )}
        </section>
    </main>
  );
}
