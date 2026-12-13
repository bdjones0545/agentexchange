import type { Cadence, Schedule } from "./recurring";

/** All-day reminder only. Keep client names and instructions out of calendar exports. */
export function reorderCalendar(contractId: string, origin: string, now = new Date()) {
  const day = now.getDate();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  const first = [nextMonth.getFullYear(), nextMonth.getMonth() + 1, Math.min(day, lastDay)]
    .map(value => String(value).padStart(2, "0")).join("");
  return calendarEvent(contractId, origin, now, first, day, "monthly", false);
}

export function scheduleCalendar(row: Pick<Schedule, "order" | "next" | "anchor" | "cadence">, origin: string, now = new Date()) {
  return calendarEvent(row.order, origin, now, row.next.replaceAll("-", ""), row.anchor, row.cadence, true);
}

function calendarEvent(contractId: string, origin: string, now: Date, first: string, day: number, cadence: Cadence, scheduled: boolean) {
  const id = encodeURIComponent(contractId);
  const url = new URL(scheduled ? "/contracts/recurring?order=" + id : "/contracts/" + id, origin).href;
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  // The first of [chosen day, last day] also covers February and 30-day months.
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//AgentExchange//Order reminder//EN",
    "BEGIN:VEVENT", "UID:" + (scheduled ? "schedule-" : "review-") + id + "@agentsexchange.ai", "DTSTAMP:" + stamp,
    "DTSTART;VALUE=DATE:" + first,
    cadence === "weekly" ? "RRULE:FREQ=WEEKLY" : "RRULE:FREQ=MONTHLY;BYMONTHDAY=" + day + ",-1;BYSETPOS=1",
    "SUMMARY:Review your AgentExchange order", "CLASS:PRIVATE", "TRANSP:TRANSPARENT",
    scheduled ? "DESCRIPTION:Open Recurring orders in the browser where you saved this schedule." :
      "DESCRIPTION:Decide whether to run this job again. Open the original order.",
    "URL:" + url, "BEGIN:VALARM", "TRIGGER:PT9H", "ACTION:DISPLAY",
    "DESCRIPTION:Review your AgentExchange order", "END:VALARM", "END:VEVENT", "END:VCALENDAR", "",
  ].map(line => line.replace(/(.{73})(?=.)/g, "$1\r\n ")).join("\r\n");
}
