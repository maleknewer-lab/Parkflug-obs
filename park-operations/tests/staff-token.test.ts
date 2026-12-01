import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/permissions";
import { systemSender } from "@/lib/notifications/rules";
import { handoverMail, staffLinkMail, type MailFooter } from "@/lib/notifications/templates";
import { checkNewPassword, hashToken, inviteLink, looksLikeToken, newToken, tokenState } from "@/lib/staff-token";

describe("staff tokens", () => {
  it("random token, only the hash is stored, validity per purpose", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    const a = newToken("invite", now);
    const b = newToken("reset", now);
    expect(looksLikeToken(a.token)).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
    expect(a.expiresAt.getTime() - now.getTime()).toBe(72 * 3_600_000);
    expect(b.expiresAt.getTime() - now.getTime()).toBe(24 * 3_600_000);
  });
  it("rejects malformed tokens", () => {
    expect(looksLikeToken("abc")).toBe(false);
    expect(looksLikeToken("a".repeat(42) + "/")).toBe(false);
  });
  it("token state", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    const later = new Date("2026-12-02T10:00:00Z");
    const row = { usedAt: null, expiresAt: later, user: { active: true } };
    expect(tokenState(row, now)).toBe("ok");
    expect(tokenState({ ...row, usedAt: now }, now)).toBe("used");
    expect(tokenState(row, later)).toBe("expired");
    expect(tokenState({ ...row, user: { active: false } }, now)).toBe("inactive");
  });
  it("password rules", () => {
    expect(checkNewPassword("kurz", "kurz")).toMatch(/mindestens/);
    expect(checkNewPassword("langesPasswort1", "langesPasswort2")).toMatch(/nicht gleich/);
    expect(checkNewPassword("langesPasswort1", "langesPasswort1")).toBeNull();
  });
  it("link and public route", () => {
    expect(inviteLink("https://app.x.de/", "T")).toBe("https://app.x.de/invite/T");
    expect(isPublicPath("/invite/abc")).toBe(true);
    expect(isPublicPath("/invitex")).toBe(false);
  });
});

describe("system sender", () => {
  it("name from SYSTEM_MAIL_NAME, address from SMTP_FROM / SMTP_USER", () => {
    expect(systemSender({ SMTP_USER: "info@dus-valet.de" })).toMatchObject({ from: '"Park Operations" <info@dus-valet.de>', replyTo: null });
    expect(systemSender({ SMTP_FROM: "system@x.de", SMTP_USER: "u@y.de", SYSTEM_MAIL_NAME: 'Firma <"x">' })).toMatchObject({ from: '"Firma x" <system@x.de>' });
    expect("error" in systemSender({ SMTP_USER: "login" })).toBe(true);
  });
});

const footer: MailFooter = { brandName: "DUS Valet", companyName: null, companyAddress: null, phone: null, replyTo: null, impressumUrl: null, privacyUrl: null, termsUrl: null };

describe("templates 6.2", () => {
  it("handover protocol with signature", () => {
    const m = handoverMail(
      { code: "KTOYG1199", customerName: "Max", plate: "D-XP 1", vehicle: null, checkedInAt: "01.12.2026, 10:00", mileage: "45.210 km", receivedBy: "Ali", pickup: "08.12.2026, 18:00", payment: "Bezahlt (Bar)", signatureCid: "signature" },
      footer,
    );
    expect(m.subject).toBe("Übergabeprotokoll KTOYG1199 – DUS Valet");
    expect(m.html).toContain("cid:signature");
    expect(m.text).toContain("Kilometerstand: 45.210 km");
    expect(m.text).toContain("Übernommen von: Ali");
  });
  it("invitation and reset", () => {
    const d = { name: "Ali", purpose: "invite" as const, link: "https://app.x.de/invite/T", hours: 72, role: "Fahrer" };
    const inv = staffLinkMail(d, footer);
    expect(inv.subject).toBe("Ihr Zugang zu DUS Valet");
    expect(inv.text).toContain("als Fahrer eingeladen");
    expect(inv.text).toContain("72 Stunden");
    expect(staffLinkMail({ ...d, purpose: "reset", hours: 24 }, footer).subject).toBe("Neues Passwort für DUS Valet");
  });
});
