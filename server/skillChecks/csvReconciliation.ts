import { z } from "zod";
import { gradeFindings, money, textOf, type Grade } from "./grading.js";
import { randomFrom, type Random } from "./random.js";

// Two exports of the same orders. The answer is planted while they are built, so
// it is known exactly; the formatting differences are noise the rules rule out.

type Order = { id: string; date: Date; customer: string; cents: number; status: string };
const COLUMNS = ["date", "customer", "amount", "status"] as const;
type Column = (typeof COLUMNS)[number];

const FIRST = ["Ava", "Noor", "Mateo", "Ines", "Kofi", "Lena", "Omar", "Priya", "Tomas", "Yuki", "Dana", "Hugo", "Mira", "Sean", "Zola", "Emil"];
const LAST = ["Abbott", "Bianchi", "Castro", "Dube", "Eriksen", "Fischer", "Green", "Haddad", "Ito", "Jansen", "Kaya", "Lopez", "Moreau", "Novak", "Okafor", "Patel"];
const STATUSES = ["Paid", "Pending", "Refunded", "Shipped"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const grouped = (cents: number) => money(cents).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export const RULES = [
  "Match rows on order_id. Ignore spaces around it and capital letters.",
  "Amounts are equal when they are the same number: 1250, $1,250.00 and 1250.0 are equal.",
  "Dates are equal when they are the same day. Slashed dates are month/day/year.",
  "Names and statuses are equal when only capital letters or surrounding spaces differ.",
  "A repeated row is the same order written twice in one file. List its order_id as a duplicate and treat it as one row for everything else.",
  "An order missing from one file is not also a mismatch.",
];

const line = (cells: string[]) => cells.map((cell) => (cell.includes(",") ? `"${cell}"` : cell)).join(",");
const rowA = (o: Order) => line([o.id, iso(o.date), o.customer, money(o.cents), o.status]);

/** The accounting export writes the same facts differently, at random. */
function rowB(o: Order, r: Random): string {
  const d = o.date;
  const date = r.pick([iso(d), `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`, `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`]);
  const amount = r.pick([money(o.cents), `$${grouped(o.cents)}`, grouped(o.cents), o.cents % 100 === 0 ? String(o.cents / 100) : money(o.cents)]);
  return line([
    r.chance(0.2) ? o.id.toLowerCase() : o.id,
    date,
    r.pick([o.customer, o.customer, o.customer.toUpperCase(), `${o.customer} `]),
    amount,
    r.pick([o.status, o.status.toLowerCase()]),
  ]);
}

function changed(o: Order, column: Column, r: Random): Order {
  if (column === "date") return { ...o, date: new Date(o.date.getTime() + r.pick([-2, -1, 1, 3, 7]) * 86_400_000) };
  if (column === "customer") return { ...o, customer: `${r.pick(FIRST.filter((n) => !o.customer.startsWith(n)))} ${o.customer.split(" ")[1]}` };
  if (column === "status") return { ...o, status: r.pick(STATUSES.filter((s) => s !== o.status)) };
  // Two digits the wrong way round, or a cent out: the mistakes a quick look misses.
  return { ...o, cents: o.cents + r.pick([-100, -9, -1, 1, 9, 90, 1000]) };
}

function build(seed: string) {
  const r = randomFrom(seed);
  const start = Date.UTC(2026, r.int(0, 8), 1);
  const prefix = r.pick(["ORD", "SO", "INV", "WEB"]);
  const first = r.int(1200, 8800);
  const orders: Order[] = Array.from({ length: 64 }, (_, i) => ({
    id: `${prefix}-${first + i * 2}`,
    date: new Date(start + r.int(0, 58) * 86_400_000),
    customer: `${r.pick(FIRST)} ${r.pick(LAST)}`,
    cents: r.chance(0.3) ? r.int(10, 480) * 1000 : r.int(1500, 480_000),
    status: r.pick(STATUSES),
  }));
  const mixed = r.shuffle(orders);
  const onlyA = mixed.slice(0, r.int(3, 5));
  const onlyB = mixed.slice(5, 5 + r.int(3, 5));
  const both = mixed.slice(10);
  const mismatches = new Map<string, Column[]>();
  for (const [i, order] of both.slice(0, r.int(7, 9)).entries()) mismatches.set(order.id, r.sample(COLUMNS, i === 0 ? 2 : 1));
  const rest = both.slice(9);
  const duplicatesA = rest.slice(0, r.int(2, 3));
  const duplicatesB = rest.slice(3, 3 + r.int(2, 3));

  const a = r.shuffle([...both, ...onlyA, ...duplicatesA]).map(rowA);
  const inB = both.map((order) => (mismatches.get(order.id) ?? []).reduce((o, column) => changed(o, column, r), order));
  const b = r.shuffle([...inB, ...onlyB, ...duplicatesB]).map((order) => rowB(order, r));

  const expected = new Set([
    ...onlyA.map((o) => `${o.id} only in A`),
    ...onlyB.map((o) => `${o.id} only in B`),
    ...duplicatesA.map((o) => `${o.id} duplicated in A`),
    ...duplicatesB.map((o) => `${o.id} duplicated in B`),
    ...[...mismatches].flatMap(([id, columns]) => columns.map((column) => `${id} ${column} differs`)),
  ]);
  const header = "order_id,date,customer,amount,status";
  return { exportA: [header, ...a].join("\n"), exportB: [header, ...b].join("\n"), expected };
}

const ids = z.array(z.string().max(40)).max(200);
export const answerSchema = z.object({
  only_in_a: ids,
  only_in_b: ids,
  duplicates_in_a: ids,
  duplicates_in_b: ids,
  mismatches: z.array(z.object({ order_id: z.string().max(40), column: z.string().max(20) })).max(300),
});

export function task(seed: string) {
  const { exportA, exportB } = build(seed);
  return {
    question: "Export A comes from the shop and export B from accounting. Find every real difference between them.",
    rules: RULES,
    exportA,
    exportB,
    answerFormat: { only_in_a: ["order_id"], only_in_b: ["order_id"], duplicates_in_a: ["order_id"], duplicates_in_b: ["order_id"], mismatches: [{ order_id: "order_id", column: COLUMNS.join(" | ") }] },
  };
}

export function grade(seed: string, answer: z.infer<typeof answerSchema>): Grade {
  const id = (value: string) => textOf(value).toUpperCase();
  return gradeFindings(build(seed).expected, new Set([
    ...answer.only_in_a.map((v) => `${id(v)} only in A`),
    ...answer.only_in_b.map((v) => `${id(v)} only in B`),
    ...answer.duplicates_in_a.map((v) => `${id(v)} duplicated in A`),
    ...answer.duplicates_in_b.map((v) => `${id(v)} duplicated in B`),
    ...answer.mismatches.map((m) => `${id(m.order_id)} ${textOf(m.column).toLowerCase()} differs`),
  ]));
}
