"use client";

import { useActionState } from "react";
import { cancelByCustomerAction, type ManageState } from "@/app/actions/manage-booking";

export function CancelForm({ slug, code, refundText }: { slug: string; code: string; refundText: string }) {
  const [state, action, pending] = useActionState<ManageState, FormData>(cancelByCustomerAction, {});
  return (
    <form action={action} className="pub-card">
      <h2>Buchung stornieren</h2>
      <p className="pub-note">{refundText}</p>
      {state.error && <div className="pub-error" role="alert">⚠ {state.error}</div>}
      <input type="hidden" name="brandSlug" value={slug} />
      <input type="hidden" name="code" value={code} />
      <label className="pub-field">
        E-Mail-Adresse der Buchung
        <input key={state.tries ?? 0} className="pub-inp" type="email" name="email" required maxLength={200} autoComplete="email" defaultValue={state.email ?? ""} />
      </label>
      <label className="pub-check">
        <input type="checkbox" name="confirm" required />
        <span>Ja, ich möchte diese Buchung verbindlich stornieren.</span>
      </label>
      <button className="pub-btn lg" type="submit" disabled={pending}>
        {pending ? "Wird storniert …" : "Jetzt kostenlos stornieren"}
      </button>
    </form>
  );
}
