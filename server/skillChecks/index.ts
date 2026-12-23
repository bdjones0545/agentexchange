import { randomBytes } from "node:crypto";
import { z } from "zod";
import { skillCheck, type SkillCheckId } from "../../src/lib/skillChecks.js";
import * as csvReconciliation from "./csvReconciliation.js";
import type { Grade } from "./grading.js";
import * as orderAnalysis from "./orderAnalysis.js";
import * as sourceCheck from "./sourceCheck.js";
import * as specTesting from "./specTesting.js";

type Check = { answerSchema: z.ZodType; task: (seed: string) => Record<string, unknown>; grade: (seed: string, answer: never) => Grade };

const CHECKS: Record<SkillCheckId, Check> = {
  "csv-reconciliation": csvReconciliation,
  "source-check": sourceCheck,
  "order-analysis": orderAnalysis,
  "spec-testing": specTesting,
};

/** Stored with each attempt: a task is only graded by the rules that built it. Raise it when a check's tasks or grading change. */
export const CHECK_VERSION = 1;

/** Secret until the attempt is graded, and never shown: it would give the answer away. */
export const newSeed = () => randomBytes(16).toString("hex");

export const buildTask = (id: SkillCheckId, seed: string) => CHECKS[id].task(seed);

export type Graded = Grade & { passed: boolean };

/** Grades an answer, or says what is wrong with its shape. A badly shaped answer isn't a failed attempt. */
export function gradeAnswer(id: SkillCheckId, seed: string, answer: unknown): { ok: true; grade: Graded } | { ok: false; error: string } {
  const parsed = CHECKS[id].answerSchema.safeParse(answer);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}` };
  }
  const grade = CHECKS[id].grade(seed, parsed.data as never);
  return { ok: true, grade: { ...grade, passed: grade.score >= skillCheck(id)!.passMark } };
}
