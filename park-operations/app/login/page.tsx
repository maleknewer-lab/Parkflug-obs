import { getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";
import { LoginForm } from "./login-form";

export async function generateMetadata() {
  const t = await getTranslations("login");
  return { title: `${t("title")} · Operations` };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; set?: string }> }) {
  const { error, set } = await searchParams;
  const t = await getTranslations("login");
  return (
    <div className="login page-login">
      <div className="box">
        <div className="logo" style={{ fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="m">P</span>Park Operations
          <span style={{ flex: 1 }} />
          <LocaleSwitch className="iconbtn" />
        </div>
        <div>
          <h1>{t("title")}</h1>
          <p className="muted" style={{ margin: "4px 0 0" }}>{t("intro")}</p>
        </div>
        {set === "1" && <div className="card pad" role="status">{t("passwordSaved")}</div>}
        <LoginForm initialError={error === "inactive" ? t("inactive") : undefined} />
      </div>
    </div>
  );
}
