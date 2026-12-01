import { describe, expect, it } from "vitest";
import assert from "node:assert/strict";
import { attendanceSummary, dayCell, greeting, hoursByUser, hoursInRange, todayStatus, type ShiftRow } from "../lib/attendance";
import { berlinDayRange } from "../lib/transfers/day";

const t = (s: string) => new Date(s);
const today = berlinDayRange("2026-12-10")!; // 09.12. 23:00Z – 10.12. 23:00Z
const now = t("2026-12-10T15:00:00Z");
const sh = (userId: string, a: string, b: string | null): ShiftRow => ({ userId, startedAt: t(a), endedAt: b ? t(b) : null });

describe("hours", () => {
  it("closed shift inside the day", () => assert.equal(hoursInRange(sh("u", "2026-12-10T06:00:00Z", "2026-12-10T14:30:00Z"), today, now), 8.5));
  it("open shift counts until now", () => assert.equal(hoursInRange(sh("u", "2026-12-10T13:00:00Z", null), today, now), 2));
  it("shift over midnight is split", () => {
    const s = sh("u", "2026-12-09T20:00:00Z", "2026-12-10T03:00:00Z");
    assert.equal(hoursInRange(s, today, now), 4);
    assert.equal(hoursInRange(s, berlinDayRange("2026-12-09")!, now), 3);
  });
});

describe("dayCell & status", () => {
  it("first start, last end, hours", () => {
    const c = dayCell([sh("u", "2026-12-10T06:00:00Z", "2026-12-10T10:00:00Z"), sh("u", "2026-12-10T11:00:00Z", "2026-12-10T13:00:00Z")], today, now)!;
    assert.equal(c.first.toISOString(), "2026-12-10T06:00:00.000Z");
    assert.equal(c.last!.toISOString(), "2026-12-10T13:00:00.000Z");
    assert.equal(c.hours, 6);
  });
  it("open shift today → last = null (jetzt)", () => assert.equal(dayCell([sh("u", "2026-12-10T13:00:00Z", null)], today, now)!.last, null));
  it("no shift → null", () => assert.equal(dayCell([], today, now), null));
  it("status: on duty / worked / absent", () => {
    assert.equal(todayStatus([sh("u", "2026-12-10T13:00:00Z", null)], today, now).kind, "on_duty");
    assert.equal(todayStatus([sh("u", "2026-12-10T06:00:00Z", "2026-12-10T08:00:00Z")], today, now).kind, "worked");
    assert.equal(todayStatus([sh("u", "2026-12-08T06:00:00Z", "2026-12-08T08:00:00Z")], today, now).kind, "absent");
  });
});

describe("summary", () => {
  const users = [
    { id: "a", name: "Fawaz", active: true },
    { id: "b", name: "Sara", active: true },
    { id: "c", name: "Ali", active: true },
    { id: "d", name: "Alt", active: false },
  ];
  const shifts = [sh("a", "2026-12-10T13:00:00Z", null), sh("b", "2026-12-10T06:00:00Z", "2026-12-10T12:00:00Z"), sh("c", "2026-12-08T06:00:00Z", "2026-12-08T10:00:00Z")];
  const week = { start: berlinDayRange("2026-12-04")!.start, end: today.end };
  const s = attendanceSummary(users, shifts, today, week, now);
  it("on duty, worked, absent (inactive logins ignored)", () => {
    assert.deepEqual(s.onDuty, ["Fawaz"]);
    assert.deepEqual(s.workedToday, ["Fawaz", "Sara"]);
    assert.deepEqual(s.absentToday, ["Ali"]);
    assert.equal(s.weekHours, 12);
  });
  it("hours per user", () => assert.deepEqual([...hoursByUser(shifts, week, now)], [["a", 2], ["b", 6], ["c", 4]]));
});

describe("greeting", () => {
  it("by Berlin time", () => {
    assert.equal(greeting(t("2026-12-10T07:00:00Z")), "Guten Morgen");
    assert.equal(greeting(t("2026-12-10T12:00:00Z")), "Guten Tag");
    assert.equal(greeting(t("2026-12-10T19:00:00Z")), "Guten Abend");
  });
});

import { isOpenShift, MAX_SHIFT_HOURS, shiftEnd } from "@/lib/attendance";
describe("forgotten shifts", () => {
  const start = new Date("2026-12-01T06:00:00Z");
  const row = { userId: "u", startedAt: start, endedAt: null };
  it("an open shift counts at most MAX_SHIFT_HOURS and is no longer on duty after that", () => {
    const later = new Date(start.getTime() + 30 * 3_600_000);
    expect(shiftEnd(row, later).getTime() - start.getTime()).toBe(MAX_SHIFT_HOURS * 3_600_000);
    expect(isOpenShift(row, later)).toBe(false);
    expect(isOpenShift(row, new Date(start.getTime() + 3_600_000))).toBe(true);
    expect(hoursInRange(row, { start, end: new Date(start.getTime() + 48 * 3_600_000) }, later)).toBe(MAX_SHIFT_HOURS);
  });
});
