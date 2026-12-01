import Link from "next/link";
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
  return (
    <>
      <div className="ui-kgrid">
        <Field text label="Firmenname (wie auf der Rechnung)" name="name" defaultValue={c?.name} required />
        <Field
          text
          label="Rechnungskürzel"
          name="invoicePrefix"
          defaultValue={c?.invoicePrefix ?? ""}
          hint={prefixLocked ? "Gesperrt: es gibt schon Rechnungen" : "z. B. PG → PG-2026-000001"}
          required
        />
        <Field text label="Steuernummer" name="taxNo" defaultValue={c?.taxNo ?? ""} />
        <Field text label="USt-IdNr." name="vatId" defaultValue={c?.vatId ?? ""} hint="z. B. DE123456789" />
        <Field text label="E-Mail" name="email" defaultValue={c?.email ?? ""} />
        <Field text label="Telefon" name="phone" defaultValue={c?.phone ?? ""} />
        <Field text label="Bank" name="bankName" defaultValue={c?.bankName ?? ""} />
        <Field text label="IBAN" name="iban" defaultValue={c?.iban ?? ""} />
        <Field text label="BIC" name="bic" defaultValue={c?.bic ?? ""} />
      </div>
      <TextArea label="Anschrift" name="address" defaultValue={c?.address} hint="Straße, PLZ Ort – eine Zeile pro Zeile auf der Rechnung" />
      <TextArea label="Fußzeile der Rechnung (optional)" name="invoiceFooter" defaultValue={c?.invoiceFooter} hint="z. B. Inhaber, Handelsregister, Geschäftsführer" rows={2} />
      <Check label="Kleinunternehmer (§ 19 UStG): Rechnungen ohne MwSt. mit Hinweis „Umsatzsteuerfreie Leistungen gemäß § 19 UStG“" name="smallBusiness" checked={c?.smallBusiness ?? false} />
    </>
  );
}

// Firmen (admin only): legal entities with their invoice data and number series, and which brand belongs
// to which company. Invoices and the Tageskasse are kept per company.
export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireRole("admin");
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
          <h1>Firmen</h1>
          <p>
            Rechtliche Einheiten mit Rechnungsdaten. Jede Firma hat ihren eigenen lückenlosen Rechnungs-Nummernkreis und ihre
            eigene Tageskasse. Über den Rechnungen steht der Name der Marke.
          </p>
        </div>
        <Link className="btn soft" href="/admin/rates">Tarife &amp; Preise →</Link>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      <section className="card pad ui-stack">
        <div className="ui-sec-t">Marken → Firma</div>
        {companies.length === 0 && <span className="ui-meta">Zuerst unten eine Firma anlegen.</span>}
        {brands.map((b) => (
          <form key={b.id} action={assignBrandCompanyAction} className="ui-kgrid">
            <input type="hidden" name="brandId" value={b.id} />
            <label className="ui-field">
              <span>{b.name} <span className="ui-meta">· MwSt. {formatVatRate(b.vatRateBp)}</span></span>
              <select className="ui-inp" name="companyId" defaultValue={b.companyId ?? ""}>
                <option value="">— ohne Firma (keine Rechnungen) —</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <div><button className="btn" type="submit">Zuordnen</button></div>
          </form>
        ))}
        <span className="ui-meta">Der MwSt.-Satz wird pro Marke in Tarife &amp; Preise eingestellt.</span>
      </section>

      {companies.map((c) => {
        const missing = missingInvoiceData(c);
        const last = c.invoiceCounters[0];
        return (
          <section key={c.id} className="card pad ui-stack">
            <div className="ui-sec-t" style={{ marginBottom: 0 }}>
              <span className="big">{c.name}</span>
              <span className="ui-chips" style={{ marginTop: 0 }}>
                {c.invoicePrefix ? <span className="ui-chip info">{c.invoicePrefix}</span> : <span className="ui-chip warn">kein Kürzel</span>}
                <span className={`ui-chip ${c.active ? "ok" : "warn"}`}>{c.active ? "aktiv" : "inaktiv"}</span>
                <span className="ui-chip">{c._count.invoices} Rechnungen</span>
              </span>
            </div>
            <span className="ui-meta">
              Marken: {c.brands.length ? c.brands.map((b) => b.name).join(", ") : "keine"}
              {c.invoicePrefix && (
                <>
                  {" · "}Letzte Nummer: {last ? formatInvoiceNumber(c.invoicePrefix, last.year, last.last) : "noch keine"}
                </>
              )}
            </span>
            {missing.length > 0 && <div className="ui-banner">Für Rechnungen fehlt noch: {missing.join(", ")}.</div>}
            <details className="ui-details">
              <summary>Bearbeiten</summary>
              <form action={updateCompanyAction} className="ui-stack" style={{ paddingTop: 12 }}>
                <input type="hidden" name="id" value={c.id} />
                <CompanyFields c={c} prefixLocked={c._count.invoices > 0} />
                <Check label="Aktiv" name="active" checked={c.active} />
                <div><button className="btn" type="submit">Speichern</button></div>
              </form>
            </details>
          </section>
        );
      })}

      <section className="card pad">
        <details className="ui-details" open={companies.length === 0}>
          <summary>Neue Firma</summary>
          <form action={createCompanyAction} className="ui-stack" style={{ paddingTop: 12 }}>
            <CompanyFields />
            <div><button className="btn go" type="submit">Anlegen</button></div>
          </form>
        </details>
      </section>
    </div>
  );
}
