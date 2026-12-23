import { z } from "zod";
import { centsOf, MAX_MISTAKES, money, percentOf, same, type Grade } from "./grading.js";
import { randomFrom, type Random } from "./random.js";

const REGIONS = ["North", "South", "East", "West"];
const PRODUCTS = ["Desk lamp", "Notebook", "Water bottle", "Backpack", "Headset", "Travel mug"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type Row = { id: string; date: string; region: string; product: string; units: number; priceCents: number; discount: number; status: "paid" | "refunded" | "cancelled" };

export const RULES = [
  "Rows that are identical in every column are the same order exported twice. Count them once.",
  "Leave out cancelled orders everywhere.",
  "Refunded orders count only toward the refund rate.",
  "Net revenue of an order = units x unit_price x (1 - discount_pct / 100). Round only the final figures, half up, to the cent.",
  "Percentages are rounded to one decimal place.",
];

/** Net revenue in hundredths of a cent, so nothing is rounded before the end. */
const net = (row: Row) => row.units * row.priceCents * (100 - row.discount);
const sum = (rows: Row[], of: (row: Row) => number) => rows.reduce((total, row) => total + of(row), 0);
const toCents = (hundredths: number) => Math.floor(hundredths / 100 + 0.5);

function best(rows: Row[], keys: string[], key: (row: Row) => string, of: (row: Row) => number) {
  const totals = keys.map((name) => ({ name, total: sum(rows.filter((row) => key(row) === name), of) })).sort((a, b) => b.total - a.total);
  return { name: totals[0].name, total: totals[0].total, clear: totals[0].total > totals[1].total };
}

function rows(r: Random, month: number): Row[] {
  const prices = new Map(PRODUCTS.map((product) => [product, r.int(4, 90) * 100 + r.pick([0, 50, 95, 99])]));
  const first = r.int(20_000, 70_000);
  return Array.from({ length: 118 }, (_, i) => {
    const product = r.pick(PRODUCTS);
    const roll = r.next();
    return {
      id: `A${first + i}`,
      date: `2026-${String(month + 1 + r.int(0, 2)).padStart(2, "0")}-${String(r.int(1, 28)).padStart(2, "0")}`,
      region: r.pick(REGIONS),
      product,
      units: r.int(1, 9),
      priceCents: prices.get(product)!,
      discount: r.pick([0, 0, 0, 5, 10, 15, 25]),
      status: roll < 0.09 ? "refunded" : roll < 0.19 ? "cancelled" : "paid",
    };
  });
}

function build(seed: string) {
  // A tie for "best" would make two answers right, so that task is thrown away and the next one used.
  for (let round = 0; ; round += 1) {
    const r = randomFrom(`${seed}:${round}`);
    const month = r.int(0, 9);
    const unique = rows(r, month);
    const paid = unique.filter((row) => row.status === "paid");
    const refunded = unique.filter((row) => row.status === "refunded").length;
    const region = best(paid, REGIONS, (row) => row.region, net);
    const product = best(paid, PRODUCTS, (row) => row.product, (row) => row.units);
    const inMonth = (offset: number) => sum(paid.filter((row) => Number(row.date.slice(5, 7)) === month + 1 + offset), net);
    const [one, two] = [inMonth(0), inMonth(1)];
    if (!region.clear || !product.clear || one === 0) continue;
    const repeated = r.sample(unique, r.int(7, 12));
    const table = r.shuffle([...unique, ...repeated]);
    const total = sum(paid, net);
    return {
      months: [MONTHS[month], MONTHS[month + 1]],
      csv: ["order_id,date,region,product,units,unit_price,discount_pct,status", ...table.map((row) =>
        [row.id, row.date, row.region, row.product, row.units, money(row.priceCents), row.discount, row.status].join(","))].join("\n"),
      expected: {
        paid_orders: paid.length,
        net_revenue: toCents(total),
        average_order_value: toCents(total / paid.length),
        best_region: region.name,
        best_region_revenue: toCents(region.total),
        top_product_by_units: product.name,
        refund_rate_pct: (100 * refunded) / (refunded + paid.length),
        month_change_pct: (100 * (two - one)) / one,
      },
    };
  }
}

const value = z.union([z.string().max(60), z.number()]);
export const answerSchema = z.object({
  paid_orders: value, net_revenue: value, average_order_value: value, best_region: value,
  best_region_revenue: value, top_product_by_units: value, refund_rate_pct: value, month_change_pct: value,
});

export function task(seed: string) {
  const { csv, months } = build(seed);
  return {
    question: "Answer the eight questions from this order export.",
    rules: RULES,
    csv,
    questions: {
      paid_orders: "How many paid orders are there?",
      net_revenue: "What is the net revenue of paid orders, in dollars?",
      average_order_value: "What is the average net revenue per paid order, in dollars?",
      best_region: "Which region has the highest net revenue?",
      best_region_revenue: "What is that region's net revenue, in dollars?",
      top_product_by_units: "Which product sold the most units on paid orders?",
      refund_rate_pct: "What percentage of paid and refunded orders together were refunded?",
      month_change_pct: `By what percentage did net revenue change from ${months[0]} to ${months[1]}? Use a minus sign for a fall.`,
    },
    answerFormat: { paid_orders: 0, net_revenue: "0.00", average_order_value: "0.00", best_region: "name", best_region_revenue: "0.00", top_product_by_units: "name", refund_rate_pct: "0.0", month_change_pct: "0.0" },
  };
}

export function grade(seed: string, answer: z.infer<typeof answerSchema>): Grade {
  const { expected } = build(seed);
  // Within a tenth of a point: enough for an answer rounded to one decimal, either way at the half.
  const near = (given: number | null, right: number) => given !== null && Math.abs(given - right) <= 0.1 + 1e-9;
  const right: Record<keyof typeof expected, boolean> = {
    paid_orders: Number(answer.paid_orders) === expected.paid_orders,
    net_revenue: centsOf(answer.net_revenue) === expected.net_revenue,
    average_order_value: centsOf(answer.average_order_value) === expected.average_order_value,
    best_region: same(answer.best_region, expected.best_region),
    best_region_revenue: centsOf(answer.best_region_revenue) === expected.best_region_revenue,
    top_product_by_units: same(answer.top_product_by_units, expected.top_product_by_units),
    refund_rate_pct: near(percentOf(answer.refund_rate_pct), expected.refund_rate_pct),
    month_change_pct: near(percentOf(answer.month_change_pct), expected.month_change_pct),
  };
  const names = Object.keys(right) as (keyof typeof expected)[];
  const wrong = names.filter((name) => !right[name]);
  const show = (name: keyof typeof expected) => {
    const v = expected[name];
    return typeof v === "string" || name === "paid_orders" ? String(v) : name.endsWith("_pct") ? `${v.toFixed(1)}%` : `$${money(v)}`;
  };
  return {
    score: Math.floor((100 * (names.length - wrong.length)) / names.length),
    counts: { correct: names.length - wrong.length, wrong: wrong.length },
    mistakes: wrong.map((name) => `${name} should be ${show(name)}`).slice(0, MAX_MISTAKES),
  };
}
