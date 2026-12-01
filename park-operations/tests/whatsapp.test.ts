import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/permissions";
import {
  cleanParam,
  nextStatus,
  parseWaStatuses,
  templateBody,
  templatePayload,
  toWaNumber,
  verifyWaSignature,
  WA_TEMPLATES,
  waEnvStatus,
} from "@/lib/whatsapp/rules";

describe("numbers and parameters", () => {
  it("API number = digits with country code", () => {
    expect(toWaNumber("+49 152 0000 0000")).toBe("4915200000000");
    expect(toWaNumber("0152 00000000")).toBe("4915200000000");
    expect(toWaNumber("0031 6 1234 5678")).toBe("31612345678");
    expect(toWaNumber("123")).toBeNull();
    expect(toWaNumber(null)).toBeNull();
  });
  it("parameters without line breaks, never empty", () => {
    expect(cleanParam("a\nb\t c     d")).toBe("a b c d");
    expect(cleanParam("  ")).toBe("–");
    expect(cleanParam("x".repeat(600)).length).toBe(500);
  });
});

describe("templates", () => {
  it("every template uses exactly its placeholders in order", () => {
    for (const t of Object.values(WA_TEMPLATES)) {
      const nums = [...t.text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      expect(nums).toEqual(t.params.map((_, i) => i + 1));
      expect(t.name).toMatch(/^[a-z0-9_]+$/);
    }
  });
  it("payload and log text", () => {
    const v = ["Max", "DUS Valet", "KTOYG1199", "01.12.2026, 10:00", "08.12.2026, 18:00", "https://app.x.de/manage/KTOYG1199"];
    const p = templatePayload("4915200000000", "confirmation", v);
    expect(p.template.name).toBe("buchung_bestaetigt");
    expect(p.template.language.code).toBe("de");
    expect(p.template.components[0].parameters).toHaveLength(6);
    expect(templateBody("confirmation", v)).toContain("Buchungscode: KTOYG1199");
    expect(() => templatePayload("49", "landed", ["a"])).toThrow();
  });
});

describe("webhook", () => {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: { statuses: [
      { id: "wamid.A", status: "delivered" },
      { id: "wamid.B", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] },
      { id: "wamid.C", status: "weird" },
    ], messages: [{ from: "49", text: { body: "Hallo" } }] } }] }],
  });
  it("signature check", () => {
    const sig = "sha256=" + createHmac("sha256", "geheim").update(body).digest("hex");
    expect(verifyWaSignature(body, sig, "geheim")).toBe(true);
    expect(verifyWaSignature(body + " ", sig, "geheim")).toBe(false);
    expect(verifyWaSignature(body, sig, undefined)).toBe(false);
    expect(verifyWaSignature(body, null, "geheim")).toBe(false);
  });
  it("reads status events, ignores customer messages", () => {
    expect(parseWaStatuses(JSON.parse(body))).toEqual([
      { id: "wamid.A", status: "delivered", error: null },
      { id: "wamid.B", status: "failed", error: "131026 Message undeliverable" },
    ]);
    expect(parseWaStatuses({})).toEqual([]);
  });
  it("status only moves forward; failed wins", () => {
    expect(nextStatus("sent", "delivered")).toBe("delivered");
    expect(nextStatus("read", "delivered")).toBe("read");
    expect(nextStatus("read", "failed")).toBe("failed");
    expect(nextStatus("failed", "read")).toBe("failed");
  });
  it("webhook is public, env status never shows values", () => {
    expect(isPublicPath("/api/whatsapp/webhook")).toBe(true);
    const s = waEnvStatus({ WHATSAPP_TOKEN: "EAAG-secret" });
    expect(s.ready).toBe(true);
    expect(JSON.stringify(s)).not.toContain("EAAG");
  });
});

import { contactOf } from "@/lib/notifications/rules";
describe("contact in short messages", () => {
  const brand = { name: "DUS Valet", emailFromName: null, emailFromAddress: null, emailReplyTo: null, contactPhone: null };
  it("brand phone, company phone, then e-mail", () => {
    expect(contactOf({ brand: { ...brand, contactPhone: "0211 1" }, company: { name: "F", email: "f@x.de", phone: "0211 2" } })).toBe("0211 1");
    expect(contactOf({ brand, company: { name: "F", email: "f@x.de", phone: "0211 2" } })).toBe("0211 2");
    expect(contactOf({ brand, company: { name: "F", email: "f@x.de", phone: null } })).toBe("f@x.de");
    expect(contactOf({ brand, company: null })).toBeNull();
  });
});

import { cancellationNote } from "../lib/whatsapp/rules";
describe("Phase 7 templates", () => {
  it("cancellation and review templates", () => {
    expect(WA_TEMPLATES.cancellation.name).toBe("buchung_storniert");
    expect(WA_TEMPLATES.cancellation.category).toBe("UTILITY");
    expect(WA_TEMPLATES.review.name).toBe("bewertung_anfrage");
    expect(WA_TEMPLATES.review.category).toBe("MARKETING");
    expect(templateBody("review", ["Max", "ParkFlug", "https://de.trustpilot.com/evaluate/parkflug.de"])).toContain("trustpilot");
  });
  it("cancellation note", () => {
    expect(cancellationNote({ free: true, refund: "45,00 €", refundPending: false })).toContain("45,00 €");
    expect(cancellationNote({ free: true, refund: null, refundPending: false })).toBe("Es fallen keine Kosten an.");
    expect(cancellationNote({ free: false, refund: null, refundPending: false })).toContain("fällig");
  });
});
