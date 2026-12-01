import { describe, expect, it } from "vitest";
import { blockedMessage, blockOn, lotHasRoom } from "../lib/booking/availability";
import { suggestSpace } from "../lib/transfers/space";

const blocks = [
  { locationId: null, start: "2026-12-24", end: "2026-12-26", reason: "Weihnachten" },
  { locationId: "garage", start: "2027-01-10", end: "2027-01-10", reason: null },
];

describe("blocked days", () => {
  it("brand-wide and per lot", () => {
    expect(blockOn(blocks, "2026-12-25", "outdoor")?.reason).toBe("Weihnachten");
    expect(blockOn(blocks, "2027-01-10", "outdoor")).toBeNull();
    expect(blockOn(blocks, "2027-01-10", "garage")).not.toBeNull();
  });
  it("only arrival and pickup day count, parking over a blocked day is fine", () => {
    expect(blockedMessage(blocks, "2026-12-20", "2026-12-30", "outdoor")).toBeNull();
    expect(blockedMessage(blocks, "2026-12-24", "2026-12-30", "outdoor")).toContain("Anreise am 24.12.2026");
    expect(blockedMessage(blocks, "2026-12-20", "2026-12-26", "outdoor")).toContain("Rückkehr");
  });
});

describe("lot full", () => {
  it("room for one more car on every day", () => {
    expect(lotHasRoom([10, 11], 12)).toBe(true);
    expect(lotHasRoom([10, 12], 12)).toBe(false);
    expect(lotHasRoom([500], 0)).toBe(true);
  });
});

describe("space suggestion", () => {
  it("lowest free number up to the capacity", () => {
    expect(suggestSpace(5, ["1", "2", "4"], [])).toBe("3");
    expect(suggestSpace(3, ["1", "2", "3"], ["A2", "A10", "A1"])).toBe("A1");
    expect(suggestSpace(2, ["1", "2"], ["1"])).toBeNull();
    expect(suggestSpace(0, ["A1"], ["A10", "A1", "A2"])).toBe("A2");
  });
});
