"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { createStaffAction, resetPasswordAction, sendPasswordLinkAction, type StaffState } from "@/app/actions/staff";
import { ServerText } from "@/components/server-text";

function Result({ s }: { s: StaffState }) {
  const t = useTranslations("adminStaff");
  return (
    <>
      <div className="err" role="alert"><ServerText text={s.error} /></div>
      {s.ok && (
        <div className="card pad grid tight">
          <b>{s.ok}</b>
          {s.email && <span>{t("email")}: <code>{s.email}</code></span>}
          {s.password && <span>{t("password")}: <code className="pw">{s.password}</code></span>}
          {s.link && <span>{t("link")}: <code className="pw">{s.link}</code></span>}
        </div>
      )}
    </>
  );
}

export function CreateStaffForm() {
  const t = useTranslations("adminStaff");
  const tr = useTranslations("roles");
  const [state, action, pending] = useActionState<StaffState, FormData>(createStaffAction, {});
  return (
    <form action={action} className="grid">
      <label className="field">{t("name")}<input className="inp" name="name" required /></label>
      <label className="field">{t("email")}<input className="inp" name="email" type="email" autoComplete="off" required /></label>
      <label className="field">{t("colRole")}
        <select className="inp" name="role" defaultValue="fahrer">
          <option value="fahrer">{tr("fahrer")}</option>
          <option value="dispo">{tr("dispo")}</option>
          <option value="admin">{tr("admin")}</option>
        </select>
      </label>
      <label className="field">{t("colAccess")}
        <select className="inp" name="access" defaultValue="invite">
          <option value="invite">{t("accessInvite")}</option>
          <option value="password">{t("accessPassword")}</option>
        </select>
      </label>
      <label className="field">{t("passwordField")}
        <input className="inp" name="password" type="text" autoComplete="off" placeholder={t("passwordMin")} />
      </label>
      <Result s={state} />
      <button className="btn" type="submit" disabled={pending}>{pending ? t("saving") : t("create")}</button>
    </form>
  );
}

export function ResetPasswordForm({ id }: { id: string }) {
  const t = useTranslations("adminStaff");
  const [state, action, pending] = useActionState<StaffState, FormData>(resetPasswordAction, {});
  return (
    <form action={action} className="grid tight">
      <input type="hidden" name="id" value={id} />
      <input className="inp" name="password" type="text" autoComplete="off" placeholder={t("newPassword")} />
      <button className="btn" type="submit" disabled={pending}>{t("resetPassword")}</button>
      <Result s={state} />
    </form>
  );
}

export function PasswordLinkForm({ id }: { id: string }) {
  const t = useTranslations("adminStaff");
  const [state, action, pending] = useActionState<StaffState, FormData>(sendPasswordLinkAction, {});
  return (
    <form action={action} className="grid tight">
      <input type="hidden" name="id" value={id} />
      <button className="btn soft" type="submit" disabled={pending}>{t("sendLink")}</button>
      <Result s={state} />
    </form>
  );
}
