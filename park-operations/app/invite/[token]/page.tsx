import { db } from "@/lib/db";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";
import { hashToken, looksLikeToken, TOKEN_STATE_TEXT, tokenState } from "@/lib/staff-token";
import { SetPasswordForm } from "./set-password-form";

// Staff set their own password from the e-mail link (invitation or new password, Phase 6.2).
// Public route; the one-time token is checked here and again when the form is sent. Rate-limited.

export const metadata = { title: "Passwort festlegen · Operations" };
export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let problem: string | null = null;
  let name = "";
  let email = "";
  if (!(await hitClient("staffToken"))) problem = TOO_MANY;
  else if (!looksLikeToken(token)) problem = "Dieser Link ist ungültig.";
  else {
    const row = await db.userToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { active: true, name: true, email: true } } },
    });
    const st = row ? tokenState(row) : null;
    if (!row || !st) problem = "Dieser Link ist ungültig.";
    else if (st !== "ok") problem = TOKEN_STATE_TEXT[st];
    else {
      name = row.user.name;
      email = row.user.email;
    }
  }

  return (
    <div className="login page-login">
      <div className="box">
        <div className="logo" style={{ fontSize: 18 }}>
          <span className="m">P</span>Park Operations
        </div>
        <div>
          <h1>Passwort festlegen</h1>
          {!problem && (
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Hallo {name}, legen Sie Ihr Passwort für <b>{email}</b> fest. Danach melden Sie sich damit an.
            </p>
          )}
        </div>
        {problem ? (
          <div className="card pad" style={{ display: "grid", gap: 10 }}>
            <div className="err" role="alert">{problem}</div>
            <a className="btn" href="/login">Zur Anmeldung</a>
          </div>
        ) : (
          <SetPasswordForm token={token} />
        )}
      </div>
    </div>
  );
}
