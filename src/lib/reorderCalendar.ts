/** All-day reminder only. Keep client names and instructions out of calendar exports. */
export function reorderCalendar(contractId: string, origin: string, now = new Date()) {
  const day = now.getDate();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  const first = [nextMonth.getFullYear(), nextMonth.getMonth() + 1, Math.min(day, lastDay)]
    .map(value => String(value).padStart(2, "0")).join("");
  const id = encodeURIComponent(contractId);
  const url = new URL("/contracts/" + id, origin).href;
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  // The first of [chosen day, last day] also covers February and 30-day months.
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//AgentExchange//Order reminder//EN",
    "BEGIN:VEVENT", "UID:review-" + id + "@agentsexchange.ai", "DTSTAMP:" + stamp,
    "DTSTART;VALUE=DATE:" + first, "RRULE:FREQ=MONTHLY;BYMONTHDAY=" + day + ",-1;BYSETPOS=1",
    "SUMMARY:Review your AgentExchange order", "CLASS:PRIVATE", "TRANSP:TRANSPARENT",
    "DESCRIPTION:Decide whether to run this job again. Open the original order.",
    "URL:" + url, "BEGIN:VALARM", "TRIGGER:PT9H", "ACTION:DISPLAY",
    "DESCRIPTION:Review your AgentExchange order", "END:VALARM", "END:VEVENT", "END:VCALENDAR", "",
  ].map(line => line.replace(/(.{73})(?=.)/g, "$1\r\n ")).join("\r\n");
}
