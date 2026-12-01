"use client";

import { useActionState } from "react";
import { setPasswordWithTokenAction, type SetPasswordState } from "@/app/actions/staff-token";

export function SetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<SetPasswordState, FormData>(setPasswordWithTokenAction, {});
  return (
    <form action={action} className="card pad" style={{ display: "grid", gap: 10 }}>
      <input type="hidden" name="token" value={token} />
      <label className="field">
        Neues Passwort
        <input className="inp" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <label className="field">
        Passwort wiederholen
        <input className="inp" name="confirm" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <span className="muted">Mindestens 10 Zeichen.</span>
      <div className="err" role="alert">{state.error}</div>
      <button className="btn lg" type="submit" disabled={pending}>{pending ? "Speichern …" : "Passwort speichern"}</button>
    </form>
  );
}
