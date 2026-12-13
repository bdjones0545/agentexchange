import { localDay, nextReview, validDay } from "./recurring";

// Proposed prices for the browser-only subscription simulator. No payment API calls.
export const agencyPrices = { monthly: 4900, yearly: 49000 };
export type Interval = keyof typeof agencyPrices;
export type AgencyAction = "monthly" | "yearly" | "cancel" | "resume" | "retry" | "end" | "advance" | "fail" | "reset";
type Entry = { day: string; label: string; cents?: number };
export type Plan = {
  status: "standard" | "active" | "ending" | "failed";
  interval: Interval;
  nextInterval: Interval;
  due: string;
  anchor: number;
  // The test clock belongs to this profile and affects subscription dates only.
  clock: string;
  history: Entry[];
};

export function standard(): Plan {
  return { status: "standard", interval: "monthly", nextInterval: "monthly", due: "", anchor: 1, clock: "", history: [] };
}

export function hasAgency(plan: Plan) {
  return plan.status === "active" || plan.status === "ending";
}

export function renewalDay(start: string, interval: Interval, anchor = Number(start.slice(-2))) {
  if (interval === "monthly") return nextReview({ next: start, anchor, cadence: "monthly" }, start);
  const year = Number(start.slice(0, 4)) + 1;
  const month = Number(start.slice(5, 7));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return year + start.slice(4, 8) + String(Math.min(anchor, last)).padStart(2, "0");
}

function record(state: Plan, day: string, label: string, cents?: number): Plan {
  return { ...state, history: [{ day, label, cents }, ...state.history].slice(0, 24) };
}

function start(state: Plan, day: string, interval: Interval, label: string, anchor = Number(day.slice(-2))) {
  return record({
    ...state, status: "active", interval, nextInterval: interval, anchor,
    due: renewalDay(day, interval, anchor),
  }, day, label + " · " + interval, agencyPrices[interval]);
}

function expire(state: Plan, day: string) {
  return record({ ...standard(), clock: state.clock, history: state.history }, day, "Returned to Standard");
}

export function effectivePlan(state: Plan, today: string): Plan {
  const day = state.clock > today ? state.clock : today;
  let current = state;
  while (hasAgency(current) && current.due <= day) {
    if (current.status === "ending") return expire(current, current.due);
    current = start(current, current.due, current.nextInterval, "Renewal", current.anchor);
  }
  return current;
}

export function applyAction(state: Plan, action: AgencyAction, today: string): Plan {
  const day = state.clock > today ? state.clock : today;
  if (action === "reset") return standard();
  if (hasAgency(state) && state.due <= day) throw new Error("Review the new billing period.");
  if (action === "monthly" || action === "yearly") {
    if (state.status === "standard") return start(state, day, action, "Started Agency");
    if (state.status === "active" && action !== state.nextInterval) {
      return record({ ...state, nextInterval: action }, day,
        action === state.interval ? "Plan change removed" : "Next renewal · " + action);
    }
  }
  if (action === "cancel" && state.status === "active") {
    return record({ ...state, status: "ending", nextInterval: state.interval }, day, "Renewal cancelled");
  }
  if (action === "resume" && state.status === "ending") {
    return record({ ...state, status: "active" }, day, "Renewal resumed");
  }
  if (action === "advance" && hasAgency(state)) {
    return effectivePlan({ ...state, clock: state.due }, state.due);
  }
  if (action === "fail" && state.status === "active") {
    return record({ ...state, status: "failed", clock: state.due, due: "" }, state.due, "Renewal failed");
  }
  if (state.status === "failed") {
    if (action === "retry") return start(state, day, state.nextInterval, "Retry succeeded");
    if (action === "end") return expire(state, day);
  }
  throw new Error("Plan changed. Review your current options.");
}

export const planKey = (profile: string) => "ax-agency:v1:" + profile;

export function readPlan(storage: Storage, profile: string, today = localDay()) {
  const raw = storage.getItem(planKey(profile));
  if (raw === null) return standard();
  const state = JSON.parse(raw) as Plan;
  if (!state || !["standard", "active", "ending", "failed"].includes(state.status) ||
      ![state.interval, state.nextInterval].every(i => i === "monthly" || i === "yearly") ||
      !Number.isInteger(state.anchor) || state.anchor < 1 || state.anchor > 31 ||
      (hasAgency(state) ? !validDay(state.due) : state.due !== "") ||
      (state.clock !== "" && !validDay(state.clock)) ||
      !Array.isArray(state.history) || !state.history.every(entry => entry && validDay(entry.day) &&
        typeof entry.label === "string" && (entry.cents === undefined || Number.isSafeInteger(entry.cents)))) {
    throw new Error("Unable to read the local plan.");
  }
  return effectivePlan(state, today);
}

export function changePlan(storage: Storage, profile: string, expected: Plan, action: AgencyAction, today = localDay()) {
  const state = readPlan(storage, profile, today);
  if (JSON.stringify(state) !== JSON.stringify(expected)) throw new Error("Your plan changed. Review it again.");
  const next = applyAction(state, action, today);
  storage.setItem(planKey(profile), JSON.stringify(next));
  return next;
}
