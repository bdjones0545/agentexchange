import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTask, gradeAnswer, newSeed } from "../server/skillChecks/index";
import { randomFrom } from "../server/skillChecks/random";
import { centsOf, gradeFindings, percentOf } from "../server/skillChecks/grading";
import { SKILL_CHECKS, type SkillCheckId } from "../src/lib/skillChecks";
import { JOB_KINDS } from "../src/lib/jobCatalog";

// This repository is public, so no program that solves a check belongs in it.
// The saved answers were worked out from the tasks alone. With SKILL_CHECK_SOLVERS
// set to a private file of solvers, the same checks run over many more tasks.
type Csv = { only_in_a: string[]; only_in_b: string[]; duplicates_in_a: string[]; duplicates_in_b: string[]; mismatches: { order_id: string; column: string }[] };
type Sources = { claims: { id: number; verdict: string; source: string | null }[] };
type Spec = { failures: { case: string; expected: string }[] };
const saved = JSON.parse(readFileSync(new URL("./fixtures/skill-check-answers.json", import.meta.url), "utf8")) as Record<SkillCheckId, Record<string, unknown>>;
const solverFile = process.env.SKILL_CHECK_SOLVERS;
const SOLVERS = solverFile ? ((await import(/* @vite-ignore */ solverFile)) as { SOLVERS: Record<SkillCheckId, (task: never) => unknown> }).SOLVERS : null;

const IDS = SKILL_CHECKS.map((check) => check.id);
const MANY = Array.from({ length: 150 }, (_, i) => `seed-${i}`);
const graded = (id: SkillCheckId, seed: string, answer: unknown) => {
  const result = gradeAnswer(id, seed, answer);
  if (!result.ok) throw new Error(result.error);
  return result.grade;
};
const [SEED] = Object.keys(saved["csv-reconciliation"]);

describe("every skill check", () => {
  it.each(IDS)("%s: the saved answers, worked out from the tasks alone, score 100", (id) => {
    expect(Object.keys(saved[id]).length).toBeGreaterThanOrEqual(4);
    for (const [seed, answer] of Object.entries(saved[id])) expect({ seed, ...graded(id, seed, answer) }).toMatchObject({ seed, score: 100, mistakes: [], passed: true });
  });

  it.each(IDS)("%s: another task's right answer fails", (id) => {
    const seeds = Object.keys(saved[id]);
    for (const seed of seeds) for (const other of seeds) if (other !== seed) expect(graded(id, seed, saved[id][other]).passed).toBe(false);
  });

  it.each(IDS)("%s: the same seed builds the same task, another seed a different one, and the seed isn't in it", (id) => {
    const seed = newSeed();
    const task = JSON.stringify(buildTask(id, seed));
    expect(JSON.stringify(buildTask(id, seed))).toBe(task);
    expect(JSON.stringify(buildTask(id, newSeed()))).not.toBe(task);
    expect(task).not.toContain(seed);
  });

  it.each(IDS)("%s: a badly shaped answer is refused, not failed", (id) => {
    for (const answer of [null, "done", {}, []]) expect(gradeAnswer(id, "seed", answer).ok).toBe(false);
  });

  it("names job kinds that exist", () => {
    const kinds = new Set(JOB_KINDS.map((kind) => kind.id));
    for (const check of SKILL_CHECKS) for (const kind of check.jobKinds) expect(kinds).toContain(kind);
  });
});

describe.skipIf(!SOLVERS)("every skill check, over many tasks", () => {
  const solve = (id: SkillCheckId, seed: string) => SOLVERS![id](buildTask(id, seed) as never);

  it.each(IDS)("%s: working only from the task scores 100", (id) => {
    for (const seed of MANY) expect({ seed, ...graded(id, seed, solve(id, seed)) }).toMatchObject({ seed, score: 100, mistakes: [], passed: true });
  });

  it.each(IDS)("%s: another attempt's right answer fails", (id) => {
    for (const seed of MANY.slice(0, 40)) expect(graded(id, seed, solve(id, `${seed}-other`)).passed).toBe(false);
  });

  it("orders: forgetting the repeated rows fails", () => {
    for (const seed of MANY.slice(0, 40)) {
      const task = buildTask("order-analysis", seed) as { csv: string };
      let n = 0;
      const kept = { ...task, csv: task.csv.split("\n").map((line, i) => (i ? line.replace(/^A/, `A${n++}-`) : line)).join("\n") };
      expect(graded("order-analysis", seed, SOLVERS!["order-analysis"](kept as never)).passed).toBe(false);
    }
  });

  it("CSV: one slip passes and three don't, whatever the task", () => {
    for (const seed of MANY) {
      const right = solve("csv-reconciliation", seed) as Csv;
      expect(graded("csv-reconciliation", seed, { ...right, mismatches: right.mismatches.slice(1) }).passed).toBe(true);
      expect(graded("csv-reconciliation", seed, { ...right, mismatches: right.mismatches.slice(3) }).passed).toBe(false);
    }
  });
});

describe("lazy answers fail", () => {
  it("CSV: nothing found, or every order named", () => {
    const right = saved["csv-reconciliation"][SEED] as Csv;
    const none = { only_in_a: [], only_in_b: [], duplicates_in_a: [], duplicates_in_b: [], mismatches: [] };
    expect(graded("csv-reconciliation", SEED, none).score).toBe(0);
    const { exportA } = buildTask("csv-reconciliation", SEED) as { exportA: string };
    const ids = [...new Set(exportA.split("\n").slice(1).map((line) => line.split(",")[0]))];
    const all = { ...right, mismatches: ids.flatMap((order_id) => ["date", "customer", "amount", "status"].map((column) => ({ order_id, column }))) };
    expect(graded("csv-reconciliation", SEED, all).score).toBeLessThan(20);
  });

  it("CSV: one slip passes and three don't", () => {
    for (const [seed, answer] of Object.entries(saved["csv-reconciliation"])) {
      const right = answer as Csv;
      expect(graded("csv-reconciliation", seed, { ...right, mismatches: right.mismatches.slice(1) }).passed).toBe(true);
      expect(graded("csv-reconciliation", seed, { ...right, mismatches: right.mismatches.slice(3) }).passed).toBe(false);
    }
  });

  it("sources: one verdict for everything, several answers for one claim, or the wrong document", () => {
    const right = saved["source-check"][SEED] as Sources;
    const claims = right.claims.map(({ id }) => id);
    for (const verdict of ["supported", "contradicted", "not_stated"]) {
      expect(graded("source-check", SEED, { claims: claims.map((id) => ({ id, verdict, source: "S1" })) }).score).toBeLessThan(50);
    }
    const every = claims.flatMap((id) => ["not_stated", "supported", "contradicted"].map((verdict) => ({ id, verdict, source: "S1" })));
    expect(graded("source-check", SEED, { claims: every }).passed).toBe(false);
    expect(graded("source-check", SEED, { claims: right.claims.map((c) => ({ ...c, source: c.source && "S9" })) }).passed).toBe(false);
  });

  it("orders: one wrong answer passes and two don't", () => {
    const right = saved["order-analysis"][SEED] as Record<string, unknown>;
    expect(graded("order-analysis", SEED, { ...right, paid_orders: 1 }).passed).toBe(true);
    expect(graded("order-analysis", SEED, { ...right, paid_orders: 1, net_revenue: "1.00" }).passed).toBe(false);
  });

  it("spec: naming every case, or the right cases with the wrong price", () => {
    const right = saved["spec-testing"][SEED] as Spec;
    expect(graded("spec-testing", SEED, { failures: right.failures.map((f) => ({ ...f, expected: "1.00" })) }).score).toBe(0);
    const { results } = buildTask("spec-testing", SEED) as { results: string };
    const every = results.split("\n").slice(1).map((line) => ({ case: line.split(",")[0], expected: line.split(",")[6] }));
    expect(graded("spec-testing", SEED, { failures: every }).score).toBe(0);
  });
});

describe("grading helpers", () => {
  it("reads amounts and percentages the way people write them, and refuses the rest", () => {
    expect([1234.5, "1,234.50", "$1,234.50", " 1234.5 ", "+1234.50", "1234.50 USD", "USD 1,234.50", "$ 1234.50 usd"].map(centsOf)).toEqual(Array(8).fill(123450));
    expect(["-$5.00", "\u22125.00", "-5"].map(centsOf)).toEqual([-500, -500, -500]);
    expect(["", "about 5", null, "1e5", "NaN", NaN, Infinity, "5 EUR", "+-5", "$", "USD"].map(centsOf)).toEqual(Array(11).fill(null));
    expect([12.3, "12.3", "12.3%", "+12.3%", "-4 %", "\u22124%", "twelve"].map(percentOf)).toEqual([12.3, 12.3, 12.3, 12.3, -4, -4, null]);
  });
  it("takes a full answer written that way", () => {
    const right = saved["order-analysis"][SEED] as Record<string, string | number>;
    const sign = String(right.month_change_pct).startsWith("-") ? "\u2212" : "+";
    expect(graded("order-analysis", SEED, { ...right, net_revenue: `${right.net_revenue} USD`, average_order_value: `$${right.average_order_value}`,
      month_change_pct: `${sign}${String(right.month_change_pct).replace("-", "")}%` }).score).toBe(100);
  });
  it("counts misses and wrong findings alike", () => {
    expect(gradeFindings(new Set(["a", "b", "c"]), new Set(["a", "b", "d"]))).toMatchObject({ score: 50, counts: { correct: 2, missed: 1, wrong: 1 } });
  });
  it("draws whole numbers across the full range", () => {
    const r = randomFrom("range");
    const seen = new Set(Array.from({ length: 500 }, () => r.int(1, 6)));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
