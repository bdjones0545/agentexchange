import { z } from "zod";
import { centsOf, gradeFindings, money, textOf, type Grade } from "./grading.js";
import { randomFrom, type Random } from "./random.js";

// A delivery price calculator: its written rules, and results from a version
// with two or three real bugs in it. The right prices come from the rules, so a
// finding is right only when the agent worked the price out.

type Rates = { small: number; medium: number; extra: number; zoneB: number; zoneC: number; express: number; freeFrom: number; member: number; limit: number };
type Case = { id: string; weight: number; zone: "A" | "B" | "C"; express: boolean; order: number; member: boolean };
type Bug = "weight_edge" | "free_edge" | "zone_on_express" | "part_kilo" | "round_down" | "express_free";
const BUGS: Bug[] = ["weight_edge", "free_edge", "zone_on_express", "part_kilo", "round_down", "express_free"];

/** The price in cents, or null for a parcel that is too heavy. Weights are in grams, so nothing depends on float maths. */
function price(c: Case, k: Rates, bugs: ReadonlySet<Bug> = new Set()): number | null {
  if (c.weight > k.limit * 1000) return null;
  const small = bugs.has("weight_edge") ? c.weight < 1000 : c.weight <= 1000;
  const over = Math.max(0, c.weight - 5000) / 1000;
  const base = small ? k.small : k.medium + (bugs.has("part_kilo") ? Math.floor(over) : Math.ceil(over)) * k.extra;
  const zone = 100 + (c.zone === "B" ? k.zoneB : c.zone === "C" ? k.zoneC : 0);
  const express = c.express ? k.express : 0;
  const free = bugs.has("free_edge") ? c.order > k.freeFrom : c.order >= k.freeFrom;
  // Hundredths of a cent from here, so the only rounding is the last step.
  let standard = base * zone;
  if (bugs.has("zone_on_express")) standard += express * (zone - 100);
  if (free) standard = 0;
  let total = standard + (free && bugs.has("express_free") ? 0 : express * 100);
  total = total * (c.member ? 100 - k.member : 100);
  return bugs.has("round_down") ? Math.floor(total / 10_000) : Math.floor(total / 10_000 + 0.5);
}

function rates(r: Random): Rates {
  return { small: r.pick([450, 525, 595]), medium: r.pick([875, 940, 1095]), extra: r.pick([115, 135, 165]), zoneB: r.pick([15, 25, 35]), zoneC: r.pick([45, 60, 75]),
    express: r.pick([700, 850, 990]), freeFrom: r.pick([75, 100, 120]) * 100, member: r.pick([5, 10, 15]), limit: r.pick([20, 25, 30]) };
}

function rules(k: Rates): string[] {
  return [
    `1. Base price: $${money(k.small)} up to and including 1 kg. $${money(k.medium)} above 1 kg, up to and including 5 kg. Above 5 kg, $${money(k.medium)} plus $${money(k.extra)} for each kilogram over 5, and a part of a kilogram counts as a whole one.`,
    `2. Zone B adds ${k.zoneB}% to the base price. Zone C adds ${k.zoneC}%. Zone A adds nothing.`,
    `3. Orders of $${money(k.freeFrom)} or more pay nothing for rules 1 and 2.`,
    `4. Express adds $${money(k.express)}. The zone increase doesn't apply to it, and free delivery doesn't remove it.`,
    `5. Members get ${k.member}% off the total of the rules above.`,
    `6. A parcel over ${k.limit} kg is refused, and its price is REFUSED.`,
    "7. Round once, at the end, to the nearest cent. Half a cent rounds up.",
  ];
}

const shown = (cents: number | null) => (cents === null ? "REFUSED" : money(cents));

function build(seed: string) {
  for (let round = 0; ; round += 1) {
    const r = randomFrom(`${seed}:${round}`);
    const k = rates(r);
    const bugs = new Set(r.sample(BUGS, r.int(2, 3)));
    const weight = () => r.pick([1000, 1000, 5000, 5000, k.limit * 1000, k.limit * 1000 + 100, r.int(2, 9) * 100, r.int(11, 49) * 100, r.int(51, 160) * 100, r.int(6, 15) * 1000]);
    const order = () => r.pick([k.freeFrom, k.freeFrom, k.freeFrom - 1, r.int(1200, k.freeFrom - 500), r.int(1200, k.freeFrom - 500), r.int(1200, k.freeFrom - 500), k.freeFrom + r.int(100, 9000)]);
    const cases: Case[] = Array.from({ length: 32 }, (_, i) => ({ id: `T${String(i + 1).padStart(2, "0")}`, weight: weight(), zone: r.pick(["A", "B", "C"] as const), express: r.chance(0.45), order: order(), member: r.chance(0.4) }));
    const wrong = cases.filter((c) => price(c, k, bugs) !== price(c, k));
    // Enough to find, but most results right, and every bug showing somewhere.
    if (wrong.length < 6 || wrong.length > 14) continue;
    if ([...bugs].some((bug) => !cases.some((c) => price(c, k, new Set([bug])) !== price(c, k)))) continue;
    return { k, cases, results: cases.map((c) => price(c, k, bugs)), expected: new Set(wrong.map((c) => `${c.id} should be ${shown(price(c, k))}`)) };
  }
}

export const answerSchema = z.object({ failures: z.array(z.object({ case: z.string().max(10), expected: z.union([z.string().max(20), z.number()]) })).max(64) });

export function task(seed: string) {
  const { k, cases, results } = build(seed);
  return {
    question: "Check each result against the rules. List every case whose price is wrong, with the right price.",
    rules: rules(k),
    results: ["case,weight_kg,zone,express,order_value,member,price", ...cases.map((c, i) =>
      [c.id, (c.weight / 1000).toFixed(1), c.zone, c.express ? "yes" : "no", money(c.order), c.member ? "yes" : "no", shown(results[i])].join(","))].join("\n"),
    answerFormat: { failures: [{ case: "T00", expected: "0.00 or REFUSED" }] },
  };
}

export function grade(seed: string, answer: z.infer<typeof answerSchema>): Grade {
  const given = answer.failures.map((f) => {
    const cents = centsOf(f.expected);
    return `${textOf(f.case).toUpperCase()} should be ${cents === null ? textOf(f.expected).toUpperCase() : money(cents)}`;
  });
  return gradeFindings(build(seed).expected, new Set(given));
}
