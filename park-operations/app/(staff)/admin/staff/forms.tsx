"use client";

import { useActionState } from "react";
import { createStaffAction, resetPasswordAction, sendPasswordLinkAction, type StaffState } from "@/app/actions/staff";

function Result({ s }: { s: StaffState }) {
  return (
    <>
      <div className="err" role="alert">{s.error}</div>
      {s.ok && (
        <div className="card pad grid tight">
          <b>{s.ok}</b>
          {s.email && <span>E-Mail: <code>{s.email}</code></span>}
          {s.password && <span>Passwort: <code className="pw">{s.password}</code></span>}
          {s.link && <span>Link: <code className="pw">{s.link}</code></span>}
        </div>
      )}
    </>
  );
}

export function CreateStaffForm() {
  const [state, action, pending] = useActionState<StaffState, FormData>(createStaffAction, {});
  return (
    <form action={action} className="grid">
      <label className="field">Name<input className="inp" name="name" required /></label>
      <label className="field">E-Mail<input className="inp" name="email" type="email" autoComplete="off" required /></label>
      <label className="field">Rolle
        <select className="inp" name="role" defaultValue="fahrer">
          <option value="fahrer">Fahrer</option>
          <option value="dispo">Büro</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <label className="field">Zugang
        <select className="inp" name="access" defaultValue="invite">
          <option value="invite">Einladung per E-Mail (Mitarbeiter setzt sein Passwort selbst)</option>
          <option value="password">Passwort jetzt festlegen und selbst weitergeben</option>
        </select>
      </label>
      <label className="field">Passwort (nur ohne Einladung; leer = automatisch erzeugen)
        <input className="inp" name="password" type="text" autoComplete="off" placeholder="mind. 10 Zeichen" />
      </label>
      <Result s={state} />
      <button className="btn" type="submit" disabled={pending}>{pending ? "Speichern …" : "Anlegen"}</button>
    </form>
  );
}

export function ResetPasswordForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<StaffState, FormData>(resetPasswordAction, {});
  return (
    <form action={action} className="grid tight">
      <input type="hidden" name="id" value={id} />
      <input className="inp" name="password" type="text" autoComplete="off" placeholder="Neues Passwort (leer = automatisch)" />
      <button className="btn" type="submit" disabled={pending}>Passwort zurücksetzen</button>
      <Result s={state} />
    </form>
  );
}

export function PasswordLinkForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<StaffState, FormData>(sendPasswordLinkAction, {});
  return (
    <form action={action} className="grid tight">
      <input type="hidden" name="id" value={id} />
      <button className="btn soft" type="submit" disabled={pending}>Link zum Passwort setzen per E-Mail</button>
      <Result s={state} />
    </form>
  );
}
