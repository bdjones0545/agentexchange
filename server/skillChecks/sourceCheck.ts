import { z } from "zod";
import { MAX_MISTAKES, textOf, type Grade } from "./grading.js";
import { randomFrom, type Random } from "./random.js";

// Seven short documents about a made-up company, and claims about it. Each fact
// is stated in one document, or stated in one and replaced by a later one, so
// every claim has one right answer and one document that settles it.

const VERDICTS = ["supported", "contradicted", "not_stated"] as const;
type Verdict = (typeof VERDICTS)[number];
type Doc = { key: string; title: string; date: string; text: string };
type Claim = { text: string; verdict: Verdict; doc: string | null };

const NAMES = ["Halden Freight", "Northwick Tools", "Brindle Foods", "Castor Labs", "Pellam Studio", "Orrin Supply", "Tarn & Wells", "Vesper Cycles"];
const CITIES = ["Leeds", "Porto", "Tucson", "Halifax", "Ghent", "Malmo", "Boise", "Cork", "Turin", "Tampa"];
const PEOPLE = ["Ines Moreau", "Kofi Dube", "Lena Novak", "Omar Haddad", "Mira Castro", "Sean Jansen", "Yuki Ito", "Tomas Green"];
const PLANS = ["Starter", "Team", "Business"];
const DAYS = ["Monday to Friday", "Monday to Saturday", "seven days a week"];

export const RULES = [
  "Use only the documents. The company is made up, so nothing you know from elsewhere applies.",
  "supported: a document says it. contradicted: a document says something different. not_stated: no document settles it either way.",
  "When documents disagree, the one that says it replaces or corrects the other is right, whatever order they are listed in.",
  "source is the document that settles the claim, such as S3. For a replaced fact, that is the newer document. For not_stated, source is null.",
];

const other = (r: Random, value: number, steps: number[]) => value + r.pick(steps.filter((step) => value + step > 0));
const count = (n: number) => n.toLocaleString("en-US");

function build(seed: string) {
  const r = randomFrom(seed);
  const name = r.pick(NAMES);
  const [home, planned, wrongCity] = r.sample(CITIES, 3);
  const [founder, support, wrongPerson] = r.sample(PEOPLE, 3);
  const founded = r.int(1994, 2018);
  const revenue = r.int(21, 890) / 10;
  const growth = r.int(4, 38);
  const customers = r.int(12, 940) * 10;
  const staffFirst = r.int(48, 410);
  const staff = other(r, staffFirst, [-17, -9, 11, 16, 24]);
  const [plan, steady] = r.sample(PLANS, 2);
  const oldPrice = r.int(18, 90);
  const newPrice = oldPrice + r.int(3, 15);
  const steadyPrice = r.int(95, 240);
  const hours = r.pick([2, 4, 6, 8, 12]);
  const days = r.pick(DAYS);
  const returnDays = r.pick([14, 21, 30, 45, 60]);
  const openYear = r.pick([2027, 2028]);
  const oldNotice = r.pick([30, 45]);
  const newNotice = r.pick([60, 90]);

  const docs: Doc[] = [
    { key: "about", title: "About us page", date: "12 January 2026", text: r.pick([
      `${founder} started ${name} in ${founded} with one rented room in ${home}. The head office is still in ${home} today.`,
      `${name} has been based in ${home} since ${founder} founded it in ${founded}.`,
    ]) },
    { key: "results", title: "Results for 2025", date: "20 February 2026", text: r.pick([
      `Revenue for 2025 was $${revenue.toFixed(1)} million, up ${growth}% on the year before. At the end of December we served ${count(customers)} customers and employed ${staffFirst} people.`,
      `In 2025 we took $${revenue.toFixed(1)} million in revenue, which is ${growth}% more than in 2024. We ended December with ${count(customers)} customers and ${staffFirst} employees.`,
    ]) },
    { key: "correction", title: "Correction to the 2025 results", date: "3 March 2026", text: `Our results for 2025 gave the wrong number of employees. The right number at the end of December is ${staff}. This corrects the figure published on 20 February. Every other figure stands.` },
    { key: "prices", title: "Price list", date: "5 January 2026", text: `The ${plan} plan is $${oldPrice} a month. The ${steady} plan is $${steadyPrice} a month. Either plan can be cancelled with ${oldNotice} days' notice.` },
    { key: "changes", title: "Changes to plans", date: "18 May 2026", text: `From 1 June 2026 the ${plan} plan is $${newPrice} a month, and cancelling any plan takes ${newNotice} days' notice. This replaces those two points in the January price list. The ${steady} plan doesn't change.` },
    { key: "support", title: "Support policy", date: "9 April 2026", text: r.pick([
      `Our support team works ${days} and answers within ${hours} hours. ${support} leads it. Unused goods can be returned within ${returnDays} days.`,
      `${support} runs support. The team is open ${days} and replies in ${hours} hours or less. You can return unused goods for ${returnDays} days after delivery.`,
    ]) },
    { key: "interview", title: "Interview with the founder", date: "27 June 2026", text: `"We haven't opened in ${planned} yet," says ${founder}. "The lease starts in ${openYear}, and until then ${home} is our only office."` },
  ];

  const pairs: [Claim, Claim][] = [
    [{ text: `${name} was founded in ${founded}.`, verdict: "supported", doc: "about" }, { text: `${name} was founded in ${other(r, founded, [-3, -1, 1, 2])}.`, verdict: "contradicted", doc: "about" }],
    [{ text: `${name}'s revenue grew by ${growth}% in 2025.`, verdict: "supported", doc: "results" }, { text: `${name}'s revenue grew by ${other(r, growth, [-3, 2, 5, 10])}% in 2025.`, verdict: "contradicted", doc: "results" }],
    [{ text: `${name} had ${count(customers)} customers at the end of 2025.`, verdict: "supported", doc: "results" }, { text: `${name} had ${count(other(r, customers, [-50, 100, 250]))} customers at the end of 2025.`, verdict: "contradicted", doc: "results" }],
    [{ text: `${name} employed ${staff} people at the end of 2025.`, verdict: "supported", doc: "correction" }, { text: `${name} employed ${staffFirst} people at the end of 2025.`, verdict: "contradicted", doc: "correction" }],
    [{ text: `In July 2026 the ${plan} plan costs $${newPrice} a month.`, verdict: "supported", doc: "changes" }, { text: `In July 2026 the ${plan} plan costs $${oldPrice} a month.`, verdict: "contradicted", doc: "changes" }],
    [{ text: `In July 2026, cancelling a plan takes ${newNotice} days' notice.`, verdict: "supported", doc: "changes" }, { text: `In July 2026, cancelling a plan takes ${oldNotice} days' notice.`, verdict: "contradicted", doc: "changes" }],
    [{ text: `${name}'s support team gives itself ${hours} hours to answer.`, verdict: "supported", doc: "support" }, { text: `${name}'s support team gives itself ${other(r, hours, [-1, 1, 3, 12])} hours to answer.`, verdict: "contradicted", doc: "support" }],
    [{ text: `${support} leads the support team at ${name}.`, verdict: "supported", doc: "support" }, { text: `${wrongPerson} leads the support team at ${name}.`, verdict: "contradicted", doc: "support" }],
    [{ text: `The time limit for returning unused goods to ${name} is ${returnDays} days.`, verdict: "supported", doc: "support" }, { text: `The time limit for returning unused goods to ${name} is ${other(r, returnDays, [-7, 15, 30])} days.`, verdict: "contradicted", doc: "support" }],
    [{ text: `${name}'s lease in ${planned} starts in ${openYear}.`, verdict: "supported", doc: "interview" }, { text: `${name} already has an open office in ${planned}.`, verdict: "contradicted", doc: "interview" }],
  ];
  const unknown: Claim[] = [
    `${name} made a profit in 2025.`,
    `${name} has taken money from outside investors.`,
    `${name} has customers in ${wrongCity}.`,
    `${founder} started another company before ${name}.`,
    `More than half of ${name}'s customers are on the ${plan} plan.`,
    `${name} offers a discount for paying yearly.`,
    `Most of ${name}'s employees work from home.`,
    `The ${plan} plan is ${name}'s best seller.`,
  ].map((text) => ({ text, verdict: "not_stated", doc: null }));

  // One claim per fact, so no claim gives away another.
  const settled = r.shuffle(pairs).slice(0, 9).map(([yes, no], i) => (i < 4 ? yes : no));
  const ordered = r.shuffle(docs);
  const id = (key: string | null) => (key === null ? null : `S${ordered.findIndex((doc) => doc.key === key) + 1}`);
  const claims = r.shuffle([...settled, ...r.sample(unknown, 3)]).map((claim, i) => ({ id: i + 1, text: claim.text, verdict: claim.verdict, source: id(claim.doc) }));
  return { docs: ordered.map((doc, i) => ({ id: `S${i + 1}`, title: doc.title, date: doc.date, text: doc.text })), claims };
}

export const answerSchema = z.object({
  claims: z.array(z.object({ id: z.number().int(), verdict: z.enum(VERDICTS), source: z.string().max(10).nullish() })).max(40),
});

export function task(seed: string) {
  const { docs, claims } = build(seed);
  return {
    question: "Check each claim against the documents.",
    rules: RULES,
    documents: docs,
    claims: claims.map(({ id, text }) => ({ id, text })),
    answerFormat: { claims: [{ id: 1, verdict: VERDICTS.join(" | "), source: "S1 or null" }] },
  };
}

export function grade(seed: string, answer: z.infer<typeof answerSchema>): Grade {
  const { claims } = build(seed);
  // The first answer for a claim counts, so listing every option doesn't help.
  const given = new Map<number, { verdict: string; source: string }>();
  for (const a of answer.claims) if (!given.has(a.id)) given.set(a.id, { verdict: a.verdict, source: textOf(a.source).toUpperCase() });
  const wrong = claims.filter((claim) => {
    const a = given.get(claim.id);
    if (!a || a.verdict !== claim.verdict) return true;
    return claim.source !== null && a.source !== claim.source;
  });
  return {
    score: Math.floor((100 * (claims.length - wrong.length)) / claims.length),
    counts: { correct: claims.length - wrong.length, wrong: wrong.length },
    mistakes: wrong.map((claim) => `Claim ${claim.id} is ${claim.verdict}${claim.source ? ` by ${claim.source}` : ""}`).slice(0, MAX_MISTAKES),
  };
}
