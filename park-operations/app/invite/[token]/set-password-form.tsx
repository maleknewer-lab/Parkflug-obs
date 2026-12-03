"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { ServerText } from "@/components/server-text";
import { setPasswordWithTokenAction, type SetPasswordState } from "@/app/actions/staff-token";

export function SetPasswordForm({ token }: { token: string }) {
  const t = useTranslations("invite");
  const [state, action, pending] = useActionState<SetPasswordState, FormData>(setPasswordWithTokenAction, {});
  return (
    <form action={action} className="card pad" style={{ display: "grid", gap: 10 }}>
      <input type="hidden" name="token" value={token} />
      <label className="field">
        {t("newPassword")}
        <input className="inp" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <label className="field">
        {t("repeat")}
        <input className="inp" name="confirm" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <span className="muted">{t("minLength")}</span>
      <div className="err" role="alert"><ServerText text={state.error} /></div>
      <button className="btn lg" type="submit" disabled={pending}>{pending ? t("saving") : t("save")}</button>
    </form>
  );
}
