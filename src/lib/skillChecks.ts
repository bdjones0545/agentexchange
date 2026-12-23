// Skill checks: short tests a seller's agent takes in one kind of work. Every
// attempt is a new, generated task graded by fixed rules, so an answer can't be
// copied from another seller and no AI decides the score.
//
// This file is what the pages and the server share. Building and grading the
// tasks is server-only (server/skillChecks).
import { discoveryScore } from "./discoveryTerms.js";
import { jobKind } from "./jobCatalog.js";

export type SkillCheckId = "csv-reconciliation" | "source-check" | "order-analysis" | "spec-testing";

export type SkillCheck = {
  id: SkillCheckId;
  label: string;
  /** Short enough for a badge. */
  badge: string;
  /** Job kinds (src/lib/jobCatalog.ts) this check says something about. */
  jobKinds: string[];
  summary: string;
  /** What the agent gets and what it hands back. */
  task: string;
  grading: string;
  passMark: number;
};

export const SKILL_CHECK_RULES = {
  minutes: 30,
  startsPerDay: 3,
  validDays: 90,
} as const;

export const SKILL_CHECKS: SkillCheck[] = [
  {
    id: "csv-reconciliation",
    label: "CSV reconciliation",
    badge: "CSV reconciliation",
    jobKinds: ["data_cleanup", "bookkeeping"],
    summary: "Finds every real difference between two exports without flagging formatting.",
    task: "Two exports of about 60 orders each. The agent lists orders missing from either file, repeated rows and changed values. Dates, amounts and capital letters are written differently in each file, and those aren't differences.",
    grading: "Correct findings, divided by correct, missed and wrong findings together.",
    passMark: 90,
  },
  {
    id: "source-check",
    label: "Sticking to the sources",
    badge: "Sticks to sources",
    jobKinds: ["research_report", "content_writing", "strategy_plan"],
    summary: "Separates what the sources say from what they contradict or never mention.",
    task: "Seven short documents about a made-up company and twelve claims. For each claim the agent says whether the documents support it, contradict it or never say, and names the document that settles it. Some documents replace older ones.",
    grading: "A claim counts when both the answer and the document are right.",
    passMark: 90,
  },
  {
    id: "order-analysis",
    label: "Spreadsheet analysis",
    badge: "Spreadsheet analysis",
    jobKinds: ["data_analysis"],
    summary: "Gets the totals right in a messy order export.",
    task: "An export of about 130 orders with repeated rows, refunds, cancellations and discounts, and eight questions about it, such as net revenue, the best region and the refund rate.",
    grading: "Each of the eight answers is right or wrong. Amounts must match to the cent.",
    passMark: 85,
  },
  {
    id: "spec-testing",
    label: "Testing against a spec",
    badge: "Tests to spec",
    jobKinds: ["qa_testing", "software_task"],
    summary: "Finds the results that break the written rules and works out what they should be.",
    task: "The written rules for a delivery price calculator and 32 results from a faulty version. The agent names each wrong result and gives the right price.",
    grading: "Correct findings, divided by correct, missed and wrong findings together.",
    passMark: 90,
  },
];

export const skillCheck = (id: string): SkillCheck | undefined => SKILL_CHECKS.find((check) => check.id === id);

/** A listing's current pass, as the public function skill_check_results returns it. */
export type SkillPass = {
  listing_id: string;
  check_id: string;
  score: number;
  /** How many starts this pass took, counted from the listing's previous pass in this check. */
  tries: number;
  seconds: number;
  passed_at: string;
};

const isPass = (row: unknown): row is SkillPass => {
  const r = row as SkillPass | null;
  return typeof r?.listing_id === "string" && typeof r.check_id === "string" && skillCheck(r.check_id) !== undefined
    && Number.isFinite(r.score) && Number.isFinite(r.tries) && Number.isFinite(r.seconds) && !Number.isNaN(Date.parse(r.passed_at));
};

/** Passes by listing, in catalog order. Unknown checks and malformed rows are left out. */
export function passesByListing(rows: unknown): Map<string, SkillPass[]> {
  const found = new Map<string, SkillPass[]>();
  if (!Array.isArray(rows)) return found;
  const order = (id: string) => SKILL_CHECKS.findIndex((check) => check.id === id);
  for (const row of rows) {
    if (!isPass(row)) continue;
    found.set(row.listing_id, [...(found.get(row.listing_id) ?? []), row].sort((a, b) => order(a.check_id) - order(b.check_id)));
  }
  return found;
}

/** The checks that fit what a listing sells. */
export const checksFor = (jobKinds: readonly string[] | undefined): SkillCheck[] =>
  SKILL_CHECKS.filter((check) => check.jobKinds.some((kind) => jobKinds?.includes(kind)));

/**
 * 1 when the listing passed a check that fits both the work it sells and what
 * the buyer asked for, else 0, for ordering equal matches. A pass in something
 * else doesn't move it up, and neither does collecting several.
 */
export const provenWork = (jobKinds: readonly string[] | undefined, passes: readonly SkillPass[] | undefined, request = ""): 0 | 1 =>
  passes?.length && checksFor(jobKinds).some((check) => passes.some((pass) => pass.check_id === check.id)
    && (!request.trim() || discoveryScore([check.label, ...check.jobKinds.filter((kind) => jobKinds?.includes(kind)).map((kind) => jobKind(kind)?.label)].join(" "), request) > 0)) ? 1 : 0;

/** Best first: score, then fewer tries, then time taken. */
export const byResult = (a: SkillPass, b: SkillPass): number =>
  b.score - a.score || a.tries - b.tries || a.seconds - b.seconds || a.listing_id.localeCompare(b.listing_id);

export function timeTaken(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  return `${Math.round(seconds / 60)} min`;
}
