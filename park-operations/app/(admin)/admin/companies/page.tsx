import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { assignBrandCompanyAction, createCompanyAction, updateCompanyAction } from "@/app/actions/companies";
import { db } from "@/lib/db";
import { missingInvoiceData } from "@/lib/invoices/company-form";
import { formatInvoiceNumber, formatVatRate } from "@/lib/invoices";
import { requireRole } from "@/lib/session";
import { Check, Field, Message, TextArea } from "../rates/ui";

type CompanyRow = {
  name: string;
  address: string | null;
  taxNo: string | null;
  vatId: string | null;
  email: string | null;
  phone: string | null;
  bankName: string | null;
  iban: string | null;
  bic: string | null;
  invoiceFooter: string | null;
  invoicePrefix: string | null;
  smallBusiness: boolean;
};

function CompanyFields({ c, prefixLocked }: { c?: CompanyRow; prefixLocked?: boolean }) {
  const t = useTranslations("adminCompanies");
  return (
    <>
      <div className="ui-kgrid">
        <Field text label={t("name")} name="name" defaultValue={c?.name} required />
        <Field
          text
          label={t("prefix")}
          name="invoicePrefix"
          defaultValue={c?.invoicePrefix ?? ""}
          hint={prefixLocked ? t("prefixLocked") : t("prefixHint")}
          required
        />
        <Field text label={t("taxNo")} name="taxNo" defaultValue={c?.taxNo ?? ""} />
        <Field text label={t("vatId")} name="vatId" defaultValue={c?.vatId ?? ""} hint={t("vatIdHint")} />
        <Field text label={t("email")} name="email" defaultValue={c?.email ?? ""} />
        <Field text label={t("phone")} name="phone" defaultValue={c?.phone ?? ""} />
        <Field text label={t("bank")} name="bankName" defaultValue={c?.bankName ?? ""} />
        <Field text label="IBAN" name="iban" defaultValue={c?.iban ?? ""} />
        <Field text label="BIC" name="bic" defaultValue={c?.bic ?? ""} />
      </div>
      <TextArea label={t("address")} name="address" defaultValue={c?.address} hint={t("addressHint")} />
      <TextArea label={t("footer")} name="invoiceFooter" defaultValue={c?.invoiceFooter} hint={t("footerHint")} rows={2} />
      <Check label={t("smallBusiness")} name="smallBusiness" checked={c?.smallBusiness ?? false} />
    </>
  );
}

// Firmen (admin only): legal entities with their invoice data and number series, and which brand belongs
// to which company. Invoices and the Tageskasse are kept per company.
export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireRole("admin");
  const t = await getTranslations("adminCompanies");
  const ta = await getTranslations("admin");
  const sp = await searchParams;
  const [companies, brands] = await Promise.all([
    db.company.findMany({
      orderBy: { name: "asc" },
      include: {
        brands: { select: { name: true }, orderBy: { name: "asc" } },
        _count: { select: { invoices: true } },
        invoiceCounters: { orderBy: { year: "desc" }, take: 1 },
      },
    }),
    db.brand.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, companyId: true, vatRateBp: true } }),
  ]);

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("intro")}</p>
        </div>
        <Link className="btn soft" href="/admin/rates">{t("ratesLink")}</Link>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      <section className="card pad ui-stack">
        <div className="ui-sec-t">{t("brandsTitle")}</div>
        {companies.length === 0 && <span className="ui-meta">{t("createFirst")}</span>}
        {brands.map((b) => (
          <form key={b.id} action={assignBrandCompanyAction} className="ui-kgrid">
            <input type="hidden" name="brandId" value={b.id} />
            <label className="ui-field">
              <span>{b.name} <span className="ui-meta">· {t("vat", { rate: formatVatRate(b.vatRateBp) })}</span></span>
              <select className="ui-inp" name="companyId" defaultValue={b.companyId ?? ""}>
                <option value="">{t("noCompany")}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <div><button className="btn" type="submit">{t("assign")}</button></div>
          </form>
        ))}
        <span className="ui-meta">{t("vatHint")}</span>
      </section>

      {companies.map((c) => {
        const missing = missingInvoiceData(c);
        const last = c.invoiceCounters[0];
        return (
          <section key={c.id} className="card pad ui-stack">
            <div className="ui-sec-t" style={{ marginBottom: 0 }}>
              <span className="big">{c.name}</span>
              <span className="ui-chips" style={{ marginTop: 0 }}>
                {c.invoicePrefix ? <span className="ui-chip info">{c.invoicePrefix}</span> : <span className="ui-chip warn">{t("noPrefix")}</span>}
                <span className={`ui-chip ${c.active ? "ok" : "warn"}`}>{c.active ? ta("active") : ta("inactive")}</span>
                <span className="ui-chip">{t("invoices", { n: c._count.invoices })}</span>
              </span>
            </div>
            <span className="ui-meta">
              {t("brands")} {c.brands.length ? c.brands.map((b) => b.name).join(", ") : t("none")}
              {c.invoicePrefix && (
                <>
                  {" · "}{t("lastNumber")} {last ? formatInvoiceNumber(c.invoicePrefix, last.year, last.last) : t("noneYet")}
                </>
              )}
            </span>
            {missing.length > 0 && <div className="ui-banner">{t("missing", { list: missing.join(", ") })}</div>}
            <details className="ui-details">
              <summary>{ta("edit")}</summary>
              <form action={updateCompanyAction} className="ui-stack" style={{ paddingTop: 12 }}>
                <input type="hidden" name="id" value={c.id} />
                <CompanyFields c={c} prefixLocked={c._count.invoices > 0} />
                <Check label={t("active")} name="active" checked={c.active} />
                <div><button className="btn" type="submit">{ta("save")}</button></div>
              </form>
            </details>
          </section>
        );
      })}

      <section className="card pad">
        <details className="ui-details" open={companies.length === 0}>
          <summary>{t("newCompany")}</summary>
          <form action={createCompanyAction} className="ui-stack" style={{ paddingTop: 12 }}>
            <CompanyFields />
            <div><button className="btn go" type="submit">{ta("create")}</button></div>
          </form>
        </details>
      </section>
    </div>
  );
}
