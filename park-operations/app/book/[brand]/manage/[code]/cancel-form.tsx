"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { cancelByCustomerAction, type ManageState } from "@/app/actions/manage-booking";
import { ServerText } from "@/components/server-text";

export function CancelForm({ slug, code, refundText }: { slug: string; code: string; refundText: string }) {
  const [state, action, pending] = useActionState<ManageState, FormData>(cancelByCustomerAction, {});
  const t = useTranslations("manage");
  return (
    <form action={action} className="pub-card">
      <h2>{t("cancelTitle")}</h2>
      <p className="pub-note">{refundText}</p>
      {state.error && <div className="pub-error" role="alert">⚠ <ServerText text={state.error} /></div>}
      <input type="hidden" name="brandSlug" value={slug} />
      <input type="hidden" name="code" value={code} />
      <label className="pub-field">
        {t("cancelEmail")}
        <input key={state.tries ?? 0} className="pub-inp" type="email" name="email" required maxLength={200} autoComplete="email" defaultValue={state.email ?? ""} />
      </label>
      <label className="pub-check">
        <input type="checkbox" name="confirm" required />
        <span>{t("cancelConfirm")}</span>
      </label>
      <button className="pub-btn lg" type="submit" disabled={pending}>
        {pending ? t("cancelling") : t("cancelNow")}
      </button>
    </form>
  );
}
