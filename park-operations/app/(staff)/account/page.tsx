import { getLocale, getTranslations } from "next-intl/server";
import { requirePath } from "@/lib/session";
import { db } from "@/lib/db";
import { logoutAction } from "@/app/actions/auth";
import { setLocaleAction } from "@/app/actions/locale";
import { formatDateTime, LOCALE_LABEL, LOCALES } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await getTranslations("account");
  return { title: `${t("title")} · Operations` };
}

export default async function AccountPage() {
  const user = await requirePath("/account");
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const shift = await db.shift.findFirst({ where: { userId: user.id, endedAt: null }, orderBy: { startedAt: "desc" } });
  return (
    <div className="page">
      <h1 style={{ margin: 0 }}>{t("account.title")}</h1>
      <div className="card pad" style={{ display: "grid", gap: 6 }}>
        <b>{user.name}</b>
        <span className="muted">{user.email} · {t(`roles.${user.role}`)}</span>
        <span className="muted">{shift ? t("account.shiftRunning", { since: formatDateTime(shift.startedAt, locale) }) : t("account.noShift")}</span>
      </div>
      <form action={setLocaleAction} className="card pad" style={{ display: "grid", gap: 8 }}>
        <label className="field">
          {t("common.language")}
          <select className="inp" name="locale" defaultValue={locale}>
            {LOCALES.map((l) => <option key={l} value={l}>{LOCALE_LABEL[l]}</option>)}
          </select>
        </label>
        <span className="muted">{t("account.languageHint")}</span>
        <div><button className="btn soft" type="submit">{t("common.save")}</button></div>
      </form>
      <form action={logoutAction}>
        <button className="btn" type="submit">{t("shell.logout")}</button>
      </form>
    </div>
  );
}
