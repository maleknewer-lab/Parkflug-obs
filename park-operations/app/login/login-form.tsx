"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { loginAction, type LoginState } from "@/app/actions/auth";

export function LoginForm({ initialError }: { initialError?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { error: initialError });

  const t = useTranslations("login");
  // the server returns the key "wrong" for wrong credentials, "tooMany" after too many failed logins; other texts are shown as they come
  const error = state.error === "wrong" ? t("wrong") : state.error === "tooMany" ? t("tooMany") : state.error;
  return (
    <form action={action} className="card pad" style={{ display: "grid", gap: 10 }}>
      <label className="field">
        {t("email")}
        <input className="inp" id="lgMail" name="email" type="email" autoComplete="username" placeholder="name@parkflug.de" required />
      </label>
      <label className="field">
        {t("password")}
        <input className="inp" id="lgPw" name="password" type="password" autoComplete="current-password" placeholder="••••••••" required />
      </label>
      <div className="err" role="alert">{error}</div>
      <button className="btn lg" type="submit" disabled={pending}>
        {pending ? t("pending") : t("submit")}
      </button>
    </form>
  );
}
