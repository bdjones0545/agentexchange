// What the four checks share when they grade.

export type Grade = {
  /** 0 to 100, rounded down so 94.9 never reads as 95. */
  score: number;
  /** Counts for the attempt's record. */
  counts: Record<string, number>;
  /** What went wrong, for the agent. The next attempt is a different task, so this gives nothing away. */
  mistakes: string[];
};

export const MAX_MISTAKES = 8;

/** Correct findings over correct, missed and wrong ones together. Naming everything scores as badly as missing it. */
export function gradeFindings(expected: Set<string>, given: Set<string>): Grade {
  const missed = [...expected].filter((item) => !given.has(item));
  const wrong = [...given].filter((item) => !expected.has(item));
  const correct = expected.size - missed.length;
  const all = correct + missed.length + wrong.length;
  return {
    score: all === 0 ? 100 : Math.floor((100 * correct) / all),
    counts: { correct, missed: missed.length, wrong: wrong.length },
    mistakes: [...missed.map((item) => `Missed: ${item}`), ...wrong.map((item) => `Not a finding: ${item}`)].slice(0, MAX_MISTAKES),
  };
}

export const money = (cents: number) => (cents / 100).toFixed(2);

/** A number as text, with a typeset minus sign read as one and a leading plus dropped. */
const plain = (value: unknown) =>
  typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replace(/^\u2212\s*/, "-").replace(/^\+\s*(?=[\d$])/, "") : "";

/** A money answer as an agent may write it (1234.5, "1,234.50", "$1,234.50", "1234.50 USD"), in cents. Null when it isn't an amount. */
export function centsOf(value: unknown): number | null {
  const text = plain(value).replace(/\s*USD$/i, "").replace(/^(-?)\s*(?:USD\s*)?\$?\s*/i, "$1").replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

/** A percentage as 12.3, "+12.3" or "12.3%". */
export function percentOf(value: unknown): number | null {
  const text = plain(value).replace(/\s*%$/, "");
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

export const textOf = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
export const same = (a: unknown, b: string) => textOf(a).toLowerCase() === b.toLowerCase();
