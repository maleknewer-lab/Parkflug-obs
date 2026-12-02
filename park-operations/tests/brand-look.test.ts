import { describe, expect, it } from "vitest";
import { absoluteAssetUrl, brandCssVars, contrastRatio, inkFor, parseHexColor, parseLogoUrl, readBrandColors } from "@/lib/brand/look";
import { testMail, type MailFooter } from "@/lib/notifications/templates";

describe("parseLogoUrl", () => {
  it("accepts app files under /brands and https addresses", () => {
    expect(parseLogoUrl(" /brands/parkflug/logo-dunkel.svg ")).toBe("/brands/parkflug/logo-dunkel.svg");
    expect(parseLogoUrl("/brands/dus-valet/icon-512.png")).toBe("/brands/dus-valet/icon-512.png");
    expect(parseLogoUrl("https://cdn.example.test/logo.svg")).toBe("https://cdn.example.test/logo.svg");
    expect(parseLogoUrl("")).toBeNull();
  });
  it("refuses everything else", () => {
    for (const bad of ["http://x.test/a.svg", "javascript:alert(1)", "data:image/svg+xml,<svg/>", "/brands/../secret.svg", "/etc/logo.svg", "/brands/pf/logo.exe", 'https://x.test/a"onerror=1'])
      expect(parseLogoUrl(bad)).toBeUndefined();
  });
});

describe("colours", () => {
  it("parses hex colours", () => {
    expect(parseHexColor("#ff5f00")).toBe("#FF5F00");
    expect(parseHexColor("ff5f00")).toBe("#FF5F00");
    expect(parseHexColor("#f50")).toBe("#FF5500");
    expect(parseHexColor("")).toBeNull();
    expect(parseHexColor("orange")).toBeUndefined();
  });
  it("picks the readable text colour automatically", () => {
    expect(inkFor("#FF5F00", null)).toBe("#111111"); // ParkFlug orange: black text (contrast ≈ 6.4 vs 3.0 for white)
    expect(inkFor("#2F4A7D", null)).toBe("#FFFFFF");
    expect(inkFor("#FF5F00", "#FFFFFF")).toBe("#FFFFFF");
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
  });
  it("builds CSS variables only from a valid brand colour", () => {
    expect(readBrandColors({ brand: "#1c1c1e", accent: "#e0731f" })).toEqual({ brand: "#1C1C1E", ink: null });
    expect(brandCssVars(null)).toBeNull();
    expect(brandCssVars({ brand: "red;}" })).toBeNull();
    const v = brandCssVars({ brand: "#FF5F00" })!;
    expect(v["--brand"]).toBe("#FF5F00");
    expect(v["--brand-ink"]).toBe("#111111");
    expect(v["--brand-soft"]).toContain("#FF5F00");
  });
});

describe("e-mail logo", () => {
  it("makes local files absolute", () => {
    expect(absoluteAssetUrl("/brands/parkflug/logo-dunkel.png", "https://app.example.test/")).toBe("https://app.example.test/brands/parkflug/logo-dunkel.png");
    expect(absoluteAssetUrl("/brands/parkflug/logo-dunkel.png", null)).toBeNull();
    expect(absoluteAssetUrl("https://cdn.example.test/l.png", null)).toBe("https://cdn.example.test/l.png");
    expect(absoluteAssetUrl("javascript:x", "https://a.test")).toBeNull();
  });
  const footer: MailFooter = { brandName: "ParkFlug", companyName: null, companyAddress: null, phone: null, replyTo: null, impressumUrl: null, privacyUrl: null, termsUrl: null };
  it("shows the PNG logo in the mail header, else the name", () => {
    const withLogo = testMail({ ...footer, logoUrl: "https://app.example.test/brands/parkflug/logo-dunkel.png" }, "Admin").html;
    expect(withLogo).toContain('<img src="https://app.example.test/brands/parkflug/logo-dunkel.png" alt="ParkFlug" height="40"');
    expect(testMail(footer, "Admin").html).not.toContain("<img");
    expect(testMail({ ...footer, logoUrl: "javascript:x" }, "Admin").html).not.toContain("<img");
  });
});

describe("invoice logo", async () => {
  const { invoiceLogoRef, loadLogo } = await import("@/lib/invoices/logo");
  const { renderInvoicePdf } = await import("@/lib/invoices/pdf");
  it("uses the logo stored with the invoice, else the brand's current one", () => {
    expect(invoiceLogoRef({ logo: "/brands/parkflug/logo-dunkel.png" }, "/x.png")).toBe("/brands/parkflug/logo-dunkel.png");
    expect(invoiceLogoRef({ logo: null }, "/brands/parkflug/logo-dunkel.png")).toBeNull(); // issued without a logo: stays without
    expect(invoiceLogoRef({ name: "Firma" }, "/brands/parkflug/logo-dunkel.png")).toBe("/brands/parkflug/logo-dunkel.png"); // older invoice
  });
  it("reads ParkFlug's PNG from /public, never an SVG, and puts it into the PDF", async () => {
    expect(await loadLogo("/brands/parkflug/logo-dunkel.svg")).toBeNull();
    const png = await loadLogo("/brands/parkflug/logo-dunkel.png");
    expect(png?.length).toBeGreaterThan(1000);
    const inv = {
      number: "PG-2026-000001", kind: "INVOICE" as const, issuedAt: new Date("2026-12-02T10:00:00Z"), paidAt: null,
      vatRateBp: 1900, netCents: 4202, vatCents: 798, grossCents: 5000,
      lines: [{ label: "Parken", qty: 1, unitCents: 5000, totalCents: 5000 }],
      seller: { brandName: "ParkFlug", name: "TEST Firma" }, buyer: { name: "TEST Kunde" }, service: {}, reason: null, originalNumber: null,
    };
    const without = await renderInvoicePdf(inv);
    const withLogo = await renderInvoicePdf(inv, { logoPng: png });
    expect(withLogo.length).toBeGreaterThan(without.length + 1000);
    expect((await renderInvoicePdf(inv, { logoPng: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).length).toBe(without.length);
  });
});
