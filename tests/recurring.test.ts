import { describe, expect, it, vi } from "vitest";
import { pageMetadata } from "../src/content/metadata";
import { scheduleCalendar } from "../src/lib/reorderCalendar";
import {
  canApprove, localDay, nextReview, parseLimit, readSchedules, replaceSchedule,
  scheduleKey, sendScheduled, validDay, type Schedule,
} from "../src/lib/recurring";

const key = scheduleKey("buyer");
const date = "2026-12-13";
const row: Schedule = { order: "example", cadence: "weekly", next: date, anchor: 13, limit: 7725, paused: false };
function storage() {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, value: string) => map.set(k, value),
  } as Storage;
  replaceSchedule(store, key, undefined, row);
  return store;
}

describe("recurring order dates", () => {
  it("uses the buyer's local date, validating the actual day of the month", () => {
    expect(localDay(new Date(2027, 1, 1, 23, 59))).toBe("2027-02-01");
    expect(validDay("2027-02-29")).toBe(false);
    expect(validDay("2028-02-29")).toBe(true);
    expect(validDay("2027-02-30")).toBe(false);
  });
  it("skips a future weekly review and advances a late review to the first future occurrence", () => {
    expect(nextReview(row, "2026-12-01")).toBe("2026-12-20");
    expect(nextReview(row, "2027-01-02")).toBe("2027-01-03");
    expect(nextReview(row, "2027-01-03")).toBe("2027-01-10");
  });
  it.each([
    ["2027-01-31", "2027-01-31", "2027-02-28"],
    ["2028-01-31", "2028-01-31", "2028-02-29"],
    ["2028-02-29", "2028-02-29", "2028-03-31"],
    ["2027-01-31", "2028-02-11", "2028-02-29"],
    ["2027-01-31", "2028-12-31", "2029-01-31"],
  ])("preserves the original day for %s reviewed on %s", (next, today, expected) => {
    expect(nextReview({ cadence: "monthly", next, anchor: 31 }, today)).toBe(expected);
  });
  it("keeps schedule details out of search and the calendar", () => {
    expect(pageMetadata("/contracts/recurring")).toMatchObject({ noindex: true });
    const weekly = scheduleCalendar(row, "http://localhost");
    expect(weekly).toContain("DTSTART;VALUE=DATE:20261213");
    expect(weekly).toContain("RRULE:FREQ=WEEKLY");
    expect(weekly).toContain("/contracts/recurring?order=example");
    expect(weekly).not.toMatch(/7725|buyer|note|\$77/);
    const monthly = scheduleCalendar({ ...row, next: "2027-02-28", cadence: "monthly", anchor: 31 }, "http://localhost");
    expect(monthly).toContain("RRULE:FREQ=MONTHLY;BYMONTHDAY=31,-1;BYSETPOS=1");
  });
});

describe("approval safeguards", () => {
  it("counts fees against the limit to the cent", () => {
    expect(parseLimit("77.25")).toBe(7725);
    for (const invalid of ["", "-10", "0", "4.002", "1e5", "7 0", "9999999999999999999"]) {
      expect(parseLimit(invalid)).toBeNull();
    }
    expect(canApprove(row, date, 7725)).toBe(true);
    expect(canApprove(row, date, 7726)).toBe(false);
    expect(canApprove(row, "2026-12-12", 7725)).toBe(false);
    expect(canApprove({ ...row, paused: true }, date, 7725)).toBe(false);
  });
  it("isolates profiles, detects conflicting edits and keeps other schedules on cancellation", () => {
    const store = storage();
    expect(readSchedules(store, scheduleKey("different"))).toEqual([]);
    const other = { ...row, order: "second" };
    replaceSchedule(store, key, undefined, other);
    expect(() => replaceSchedule(store, key, undefined, row)).toThrow();
    replaceSchedule(store, key, row, { ...row, paused: true });
    expect(() => replaceSchedule(store, key, row, null)).toThrow();
    expect(replaceSchedule(store, key, { ...row, paused: true }, null)).toEqual([other]);
  });
  it("rejects corrupted data without replacing saved orders", async () => {
    const store = storage();
    const send = vi.fn();
    const broken = JSON.stringify([{ ...row, limit: -100 }]);
    store.setItem(key, broken);
    await expect(sendScheduled(store, key, row, date, 7725, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(store.getItem(key)).toBe(broken);
  });
  it("reserves once and records just one successful approval even after missed weeks", async () => {
    const store = storage();
    const send = vi.fn(async () => true);
    const late = "2027-01-02";
    const first = sendScheduled(store, key, row, late, 7725, send);
    await expect(sendScheduled(store, key, row, late, 7725, send)).rejects.toThrow();
    expect(await first).toBe(true);
    expect(readSchedules(store, key)).toEqual([{ ...row, next: "2027-01-03", last: { date: late, total: 7725 } }]);
    await expect(sendScheduled(store, key, row, late, 7725, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledOnce();
  });
  it("holds an uncertain approval for manual review without advancing or retrying", async () => {
    const store = storage();
    const send = vi.fn(async () => false);
    await expect(sendScheduled(store, key, row, date, 7726, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(await sendScheduled(store, key, row, date, 7725, send)).toBe(false);
    expect(readSchedules(store, key)).toEqual([{ ...row, sending: true }]);
    await expect(sendScheduled(store, key, row, date, 7725, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledOnce();
  });
});
