import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createPaymentAccountAction, updatePaymentAccountAction } from "@/app/actions/payment-accounts";
import { db } from "@/lib/db";
import { envNamesFor, keyStatus } from "@/lib/stripe/env";
import { requireRole } from "@/lib/session";
import { Check, Field, Message } from "../rates/ui";

// Zahlungskonten (admin only). Shows WHICH environment variables each account needs and whether they are
// present on the server (yes/no only — values are never shown or stored here), and whether online payment is
// possible for the brands that use the account.
export default async function PaymentAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  await requireRole("admin");
  const t = await getTranslations("adminPaymentAccounts");
  const ta = await getTranslations("admin");
  const sp = await searchParams;
  const accounts = await db.paymentAccount.findMany({
    orderBy: { name: "asc" },
    include: { brands: { select: { name: true }, orderBy: { name: "asc" } } },
  });

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("intro")}</p>
        </div>
        <Link className="btn soft" href="/admin/rates">{t("assignBrands")}</Link>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      {accounts.length === 0 && (
        <div className="ui-banner">
          {t("noAccounts")}
        </div>
      )}

      {accounts.map((a) => {
        const names = envNamesFor(a.envKey);
        const st = keyStatus(a.envKey, process.env);
        const secret = process.env[names.secretKey] ?? "";
        const mode = secret.startsWith("sk_test_") ? t("modeTest") : secret.startsWith("sk_live_") ? t("modeLive") : t("modeUnknown");
        const allKeys = st.secretKey && st.webhookSecret && st.publishableKey;
        const ready = allKeys && a.active && a.brands.length > 0;
        const row = (label: string, varName: string, ok: boolean) => (
          <div className="ui-kv" key={varName}>
            <span>{ok ? "✅" : "❌"} <code>{varName}</code></span>
            <span className="ui-meta">{label}</span>
          </div>
        );
        return (
          <section key={a.id} className="card pad ui-stack">
            <div className="ui-sec-t" style={{ marginBottom: 0 }}>
              <span className="big">{a.name}</span>
              <span className="ui-chips" style={{ marginTop: 0 }}>
                <span className={`ui-chip ${a.active ? "ok" : "warn"}`}>{a.active ? ta("active") : ta("inactive")}</span>
                <span className="ui-chip">{mode}</span>
                <span className={`ui-chip ${ready ? "ok" : "warn"}`}>{ready ? t("ready") : t("notReady")}</span>
              </span>
            </div>
            <span className="ui-meta">{t("brandsWith")} {a.brands.length ? a.brands.map((b) => b.name).join(", ") : t("noBrands")}</span>

            <div className="ui-stack" style={{ gap: 6 }}>
              {row(t("secretKey"), names.secretKey, st.secretKey)}
              {row(t("webhookSecret"), names.webhookSecret, st.webhookSecret)}
              {row(t("publishableKey"), names.publishableKey, st.publishableKey)}
            </div>
            {!allKeys && (
              <div className="ui-banner">
                {t("missingKeys")}
              </div>
            )}

            <div className="ui-meta">
              {t("methods")}{a.paypalEnabled ? " · PayPal" : ` · ${t("paypalOff")}`}
            </div>
            <div className="ui-meta">
              {t("webhookUrl1")} <code>payment_intent.succeeded</code> {t("webhookUrlAnd")} <code>payment_intent.canceled</code>):{" "}
              <code>/api/stripe/webhook/{a.slug}</code> {t("webhookUrl2")}
            </div>

            <details className="ui-details">
              <summary>{ta("edit")}</summary>
              <form action={updatePaymentAccountAction} className="ui-stack" style={{ paddingTop: 12 }}>
                <input type="hidden" name="id" value={a.id} />
                <div className="ui-kgrid">
                  <Field text label={t("name")} name="name" defaultValue={a.name} />
                  <Field text label={t("slug")} name="slug" defaultValue={a.slug} />
                  <Field text label={t("envKey")} name="envKey" defaultValue={a.envKey} hint={t("envKeyHintEdit")} />
                </div>
                <Check label={t("active")} name="active" checked={a.active} />
                <Check label={t("paypalEnabled")} name="paypalEnabled" checked={a.paypalEnabled} />
                <div><button className="btn" type="submit">{ta("save")}</button></div>
              </form>
            </details>
          </section>
        );
      })}

      <section className="card pad ui-stack">
        <div className="ui-sec-t">{t("newAccount")}</div>
        <form action={createPaymentAccountAction} className="ui-stack">
          <div className="ui-kgrid">
            <Field text label={t("name")} name="name" hint={t("nameHint")} />
            <Field text label={t("slug")} name="slug" hint={t("slugHint")} />
            <Field text label={t("envKey")} name="envKey" defaultValue="DEFAULT" hint={t("envKeyHintNew")} />
          </div>
          <div><button className="btn go" type="submit">{ta("create")}</button></div>
        </form>
      </section>
    </div>
  );
}
