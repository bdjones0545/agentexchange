import { dollarsInputToCents } from "./money";

export type Cadence = "weekly" | "monthly";
export type Schedule = {
  order: string;
  cadence: Cadence;
  next: string;
  anchor: number;
  limit: number;
  paused: boolean;
  sending?: boolean;
  last?: { date: string; total: number };
};

// Dates are local calendar days. Arithmetic uses UTC so DST never moves a review.
export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(n => String(n).padStart(2, "0")).join("-");
}

export function validDay(day: string) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export function dayLabel(day: string) {
  return new Date(day).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export function nextReview({ cadence, next, anchor }: Pick<Schedule, "cadence" | "next" | "anchor">, today: string) {
  const start = new Date(next);
  const after = new Date(today > next ? today : next);
  if (cadence === "weekly") {
    const week = 7 * 86400000;
    const periods = Math.floor((after.getTime() - start.getTime()) / week) + 1;
    return new Date(start.getTime() + periods * week).toISOString().slice(0, 10);
  }
  // Clamp only this month. A January 31 schedule returns to March 31 after February.
  function inMonth(offset: number) {
    const date = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth() + offset + 1, 0));
    date.setUTCDate(Math.min(anchor, date.getUTCDate()));
    return date.toISOString().slice(0, 10);
  }
  const candidate = inMonth(0);
  return candidate > today && candidate > next ? candidate : inMonth(1);
}

export function parseLimit(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return null;
  const cents = dollarsInputToCents(value);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function canApprove(row: Schedule, today: string, total: number) {
  return !row.paused && !row.sending && row.next <= today &&
    Number.isSafeInteger(total) && total > 0 && total <= row.limit;
}

export function scheduleKey(profile: string) {
  return "ax-recurring:v1:" + profile;
}

function validRow(entry: Schedule) {
  return !!entry && typeof entry.order === "string" && !!entry.order &&
    (entry.cadence === "weekly" || entry.cadence === "monthly") &&
    typeof entry.next === "string" && validDay(entry.next) &&
    Number.isInteger(entry.anchor) && entry.anchor > 0 && entry.anchor <= 31 &&
    Number.isSafeInteger(entry.limit) && entry.limit > 0 &&
    typeof entry.paused === "boolean" && (entry.sending === undefined || typeof entry.sending === "boolean") &&
    (!entry.last || (validDay(entry.last.date) && Number.isSafeInteger(entry.last.total) && entry.last.total > 0));
}

export function readSchedules(storage: Storage, key: string): Schedule[] {
  const rows = JSON.parse(storage.getItem(key) ?? "[]");
  if (!Array.isArray(rows) || !rows.every(validRow) || new Set(rows.map(row => row.order)).size !== rows.length) {
    throw new Error("Invalid schedule data");
  }
  return rows;
}

// Called under an exclusive browser lock. A stale tab must never replace another tab's edit.
export function replaceSchedule(storage: Storage, key: string, before: Schedule | undefined, after: Schedule | null) {
  const rows = readSchedules(storage, key);
  const order = before?.order ?? after?.order;
  if (!order || (after && (!validRow(after) || after.order !== order)) ||
      JSON.stringify(rows.find(row => row.order === order)) !== JSON.stringify(before)) {
    throw new Error("Schedule changed");
  }
  const updated = rows.filter(row => row.order !== order);
  if (after) updated.push(after);
  storage.setItem(key, JSON.stringify(updated));
  return updated;
}

// Reserve before calling checkout. An interrupted send requires a manual check, never an automatic retry.
export async function sendScheduled(storage: Storage, key: string, row: Schedule, today: string,
  total: number, send: () => Promise<boolean>) {
  if (!canApprove(row, today, total)) throw new Error("Order cannot be approved");
  const reserved = { ...row, sending: true };
  replaceSchedule(storage, key, row, reserved);
  const sent = await send();
  if (sent) {
    replaceSchedule(storage, key, reserved, {
      ...row, next: nextReview(row, today), last: { date: today, total },
    });
  }
  return sent;
}
