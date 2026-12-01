import { describe, expect, it } from "vitest";
import { checkWindow, windowFullMessage, windowOf } from "../lib/booking/capacity";

const cap = { enabled: true, windowMinutes: 30, maxPersons: 8 };
const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00+01:00`);

describe("shuttle windows", () => {
  it("window by Berlin time", () => {
    expect(windowOf(at("09:44"), 30)).toEqual({ day: "2026-12-10", startMin: 570 });
  });
  it("switched off or no limit = always ok", () => {
    expect(checkWindow({ ...cap, enabled: false }, at("09:10"), 50, []).ok).toBe(true);
    expect(checkWindow({ ...cap, maxPersons: 0 }, at("09:10"), 50, []).ok).toBe(true);
  });
  it("counts persons in the same window only", () => {
    const rides = [{ at: at("09:05"), persons: 4 }, { at: at("09:25"), persons: 2 }, { at: at("09:30"), persons: 8 }];
    expect(checkWindow(cap, at("09:10"), 2, rides).ok).toBe(true);
    const full = checkWindow(cap, at("09:10"), 3, rides);
    expect(full.ok).toBe(false);
    if (!full.ok) {
      expect(full.window).toBe("09:00–09:30");
      expect(full.free).toBe(2);
      expect(full.suggestions[0]).toBe("08:30–09:00"); // 09:30 is full
      expect(full.suggestions).not.toContain("09:30–10:00");
      expect(windowFullMessage("arrival", full)).toContain("Anreise");
    }
  });
  it("ignores rides of other days", () => {
    expect(checkWindow(cap, at("09:10"), 8, [{ at: new Date("2026-12-11T09:10:00+01:00"), persons: 8 }]).ok).toBe(true);
  });
});
