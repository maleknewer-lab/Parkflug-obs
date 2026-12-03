import { describe, expect, it } from "vitest";
import { parsePlate } from "@/lib/booking/plate";

describe("parsePlate", () => {
  it("accepts German and foreign plates, normalized", () => {
    expect(parsePlate(" d-xp 123 ")).toBe("D-XP 123");
    expect(parsePlate("D - XP  123E")).toBe("D-XP 123E");
    expect(parsePlate("ME AB 1234")).toBe("ME AB 1234");
    expect(parsePlate("1-ABC-123")).toBe("1-ABC-123");
    expect(parsePlate("AB123CD")).toBe("AB123CD");
    expect(parsePlate("MÖ-Ü 77")).toBe("MÖ-Ü 77");
  });
  it("refuses things that are not plates", () => {
    for (const bad of ["ADMIN/BOOKINGS", "1234", "XX", "ABCDEF", "D-XP 123 456 789 0", "D--XP 1", "<script>", "D_XP1"]) {
      expect(parsePlate(bad)).toBeNull();
    }
  });
});

import { historyValue, plural } from "@/lib/format";
describe("format helpers", () => {
  it("singular / plural", () => {
    expect(plural(1, "Kind", "Kinder")).toBe("1 Kind");
    expect(plural(2, "Kind", "Kinder")).toBe("2 Kinder");
    expect(plural(0, "Kindersitz", "Kindersitze")).toBe("0 Kindersitze");
  });
  it("history values in Berlin time", () => {
    expect(historyValue("2026-12-01T09:00:00.000Z")).toBe("01.12.2026, 10:00");
    expect(historyValue("2026-07-01T09:00:00.000Z")).toBe("01.07.2026, 11:00");
    expect(historyValue(null)).toBe("—");
    expect(historyValue(true)).toBe("ja");
    expect(historyValue("D-XP 1")).toBe("D-XP 1");
  });
});

import { duplicateGroups } from "@/lib/booking/duplicates";
describe("duplicate customers", () => {
  const c = (id: string, phone: string | null, day: number) => ({ id, firstName: "A", lastName: "B", email: `${id}@x.de`, phone, createdAt: new Date(2026, 0, day), bookings: 1 });
  it("groups by normalized phone, oldest first, ignores empty/short numbers", () => {
    const g = duplicateGroups([c("b", "0170 1234567", 5), c("a", "+49 170 1234567", 2), c("z", "+49 211 5", 1), c("n", null, 1), c("m", "12", 1), c("k", "12", 2)]);
    expect(g).toHaveLength(1);
    expect(g[0].map((x) => x.id)).toEqual(["a", "b"]);
  });
});

import { dailyOccupancy, occupancyPct } from "@/lib/occupancy";
describe("occupancy", () => {
  it("counts a stay on each day from arrival day to pickup day (Berlin)", () => {
    const m = dailyOccupancy(
      [
        { arrivalAt: new Date("2026-12-01T05:00:00Z"), departureAt: new Date("2026-12-03T22:30:00Z") }, // 01–03 Berlin (22:30Z = 23:30)
        { arrivalAt: new Date("2026-12-02T23:30:00Z"), departureAt: new Date("2026-12-04T10:00:00Z") }, // 03 (00:30 Berlin) – 04
      ],
      ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"],
    );
    expect([...m.values()]).toEqual([1, 1, 2, 1, 0]);
    expect(occupancyPct(37, 250)).toBe(15);
    expect(occupancyPct(3, 0)).toBe(0);
  });
});

import { totalLabel } from "@/lib/invoices/rules";
import { parseCompanyForm } from "@/lib/invoices/company-form";
describe("Kleinunternehmer (§ 19 UStG)", () => {
  it("no 'inkl. MwSt.' for a small business, flag parsed from the form", () => {
    expect(totalLabel("Gesamtpreis", true)).toBe("Gesamtpreis");
    expect(totalLabel("Gesamtpreis", false)).toBe("Gesamtpreis (inkl. MwSt.)");
    const get = (v: Record<string, string>) => (n: string) => v[n] ?? "";
    const r = parseCompanyForm(get({ name: "Park GmbH", invoicePrefix: "PG", smallBusiness: "on" }));
    expect(r.ok && r.data.smallBusiness).toBe(true);
    const r2 = parseCompanyForm(get({ name: "Park GmbH", invoicePrefix: "PG" }));
    expect(r2.ok && r2.data.smallBusiness).toBe(false);
  });
});

import { isGermanPlate } from "@/lib/booking/plate";
import { parseFlightNumber } from "@/lib/booking/flight-number";
describe("isGermanPlate", () => {
  it("accepts German formats with or without separators", () => {
    for (const ok of ["D-XP 123", "DXP123", "ME AB 1234", "B-A 1", "D-XP 123E", "MÖ-Ü 77", "HH AB 12H"]) expect(isGermanPlate(ok)).toBe(true);
  });
  it("refuses foreign or odd plates", () => {
    for (const bad of ["AB123CD", "1-ABC-123", "D-XP 0123", "DXPABC123", "D-XP 12345", "W 12345 X"]) expect(isGermanPlate(bad)).toBe(false);
  });
});

describe("parseFlightNumber", () => {
  it("accepts IATA / ICAO flight numbers, normalized", () => {
    expect(parseFlightNumber(" ew 9421 ")).toBe("EW9421");
    expect(parseFlightNumber("LH-2021")).toBe("LH2021");
    expect(parseFlightNumber("4U812")).toBe("4U812");
    expect(parseFlightNumber("U22034")).toBe("U22034");
    expect(parseFlightNumber("DLH400A")).toBe("DLH400A");
  });
  it("refuses things that are not flight numbers", () => {
    for (const bad of ["1234", "EW", "EWX", "EW12345", "ADMIN/1", "12345A"]) expect(parseFlightNumber(bad)).toBeNull();
  });
});
