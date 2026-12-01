import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/permissions";
import { readUnsubscribeToken, reviewDue, unsubscribeToken, unsubscribeUrl } from "@/lib/notifications/unsubscribe";
import { reviewMail, type MailFooter } from "@/lib/notifications/templates";

const footer: MailFooter = { brandName: "ParkFlug", companyName: null, companyAddress: null, phone: null, replyTo: null, impressumUrl: null, privacyUrl: null, termsUrl: null };

describe("unsubscribe link", () => {
  it("signed token round trip, tamper-proof", () => {
    const t = unsubscribeToken("cmx4bn4lg00017d7n3m0fk64q", "s3cret");
    expect(readUnsubscribeToken(t, "s3cret")).toBe("cmx4bn4lg00017d7n3m0fk64q");
    expect(readUnsubscribeToken(t, "other")).toBeNull();
    expect(readUnsubscribeToken(t.replace("cmx4", "cmx5"), "s3cret")).toBeNull();
    expect(readUnsubscribeToken("x.y", "s3cret")).toBeNull();
    expect(readUnsubscribeToken(t, undefined)).toBeNull();
    expect(unsubscribeUrl("https://app.x.de/", "abcdefghij12", "s")).toMatch(/^https:\/\/app\.x\.de\/unsubscribe\/abcdefghij12\.[A-Za-z0-9_-]{32}$/);
    expect(isPublicPath("/unsubscribe/abc")).toBe(true);
  });
});

describe("review timing", () => {
  const out = new Date("2026-12-01T10:00:00Z");
  it("after the delay, not later than 7 days", () => {
    expect(reviewDue(out, 24, new Date("2026-12-02T09:59:00Z"))).toBe(false);
    expect(reviewDue(out, 24, new Date("2026-12-02T10:00:00Z"))).toBe(true);
    expect(reviewDue(out, 24, new Date("2026-12-09T10:01:00Z"))).toBe(false);
  });
});

describe("review mail", () => {
  it("has the review button and the unsubscribe link", () => {
    const m = reviewMail({ customerName: "Max", reviewUrl: "https://www.trustpilot.com/review/parkflug.de", unsubscribeUrl: "https://app.x.de/unsubscribe/abc" }, footer);
    expect(m.subject).toBe("Danke für Ihren Besuch bei ParkFlug");
    expect(m.html).toContain("https://www.trustpilot.com/review/parkflug.de");
    expect(m.html).toContain("https://app.x.de/unsubscribe/abc");
    expect(m.text).toContain("widersprechen");
  });
});
