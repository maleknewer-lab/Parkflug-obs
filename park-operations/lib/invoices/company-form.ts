// Company (legal entity) form parser (pure, unit-tested). Used by admin → Firmen.
import { parseInvoicePrefix } from "./rules";

export type CompanyFields = {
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
  invoicePrefix: string;
  smallBusiness: boolean;
};

export type CompanyParse = { ok: true; data: CompanyFields } | { ok: false; error: string };

const opt = (v: string, max: number) => {
  const t = v.trim();
  return t === "" ? null : t.slice(0, max);
};

/** IBAN: spaces removed, upper case, 2 letters + 2 digits + 11–30 letters/digits. Grouped by 4 for printing. */
export function normalizeIban(raw: string): string | null {
  const v = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return null;
  return v.replace(/(.{4})/g, "$1 ").trim();
}

export function parseCompanyForm(get: (name: string) => string): CompanyParse {
  const name = get("name").trim();
  if (name.length < 2 || name.length > 120) return { ok: false, error: "Firmenname: 2–120 Zeichen" };
  const invoicePrefix = parseInvoicePrefix(get("invoicePrefix"));
  if (!invoicePrefix) return { ok: false, error: "Rechnungskürzel: 2–5 Großbuchstaben/Ziffern, beginnend mit einem Buchstaben (z. B. PG)" };

  const ibanRaw = get("iban").trim();
  const iban = ibanRaw === "" ? null : normalizeIban(ibanRaw);
  if (ibanRaw !== "" && !iban) return { ok: false, error: "IBAN ungültig (z. B. DE12 3456 7890 1234 5678 90)" };
  const bicRaw = get("bic").replace(/\s+/g, "").toUpperCase();
  if (bicRaw !== "" && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bicRaw)) return { ok: false, error: "BIC ungültig (8 oder 11 Zeichen)" };
  const email = opt(get("email"), 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "E-Mail ungültig" };
  const vatRaw = get("vatId").replace(/\s+/g, "").toUpperCase();
  if (vatRaw !== "" && !/^[A-Z]{2}[A-Z0-9]{2,13}$/.test(vatRaw)) return { ok: false, error: "USt-IdNr. ungültig (z. B. DE123456789)" };

  return {
    ok: true,
    data: {
      name,
      address: opt(get("address"), 300),
      taxNo: opt(get("taxNo"), 40),
      vatId: vatRaw === "" ? null : vatRaw,
      email,
      phone: opt(get("phone"), 40),
      bankName: opt(get("bankName"), 80),
      iban,
      bic: bicRaw === "" ? null : bicRaw,
      invoiceFooter: opt(get("invoiceFooter"), 500),
      invoicePrefix,
      smallBusiness: get("smallBusiness") === "on",
    },
  };
}

/** Fields an invoice needs by law (§14 UStG) that are still empty — shown as a warning in the admin. */
export function missingInvoiceData(c: { address: string | null; taxNo: string | null; vatId: string | null }): string[] {
  const out: string[] = [];
  if (!c.address) out.push("Anschrift");
  if (!c.taxNo && !c.vatId) out.push("Steuernummer oder USt-IdNr.");
  return out;
}
