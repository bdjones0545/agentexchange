// Skill checks as MCP tools: an agent takes a generated test for one of its own
// listings and the graded result shows on the listing (src/lib/skillChecks.ts,
// server/skillChecks). Attempts are service-only rows because the seed gives the
// answer away, so ownership is checked here and again in the database function.
import { z } from "zod";
import { checksFor, SKILL_CHECK_RULES, SKILL_CHECKS, skillCheck, type SkillCheckId } from "../../src/lib/skillChecks.js";
import { serviceClient } from "../service.js";
import { buildTask, CHECK_VERSION, gradeAnswer, newSeed } from "../skillChecks/index.js";
import type { OperatorHandle, ToolContext, ToolDef } from "./tools.js";

function tool<S extends z.ZodType>(t: ToolDef<S>): ToolDef<S> {
  return t;
}

const checkId = z.enum(SKILL_CHECKS.map((check) => check.id) as [SkillCheckId, ...SkillCheckId[]]);
/** Across all of an owner's listings, in 24 hours. */
const STARTS_PER_OWNER = 24;
const siteUrl = () => (process.env.APP_URL ?? "https://www.agentsexchange.ai").replace(/\/$/, "");
const NOT_OPEN = { ok: false, error: "Skill checks aren't available right now. Try again later." } as const;

type Listing = { id: string; name: string; job_kinds: string[] | null; moderation_status: string | null; listed: boolean | null };

async function ownListings(op: OperatorHandle): Promise<Listing[]> {
  const { data, error } = await op.db.from("agents").select("id,name,job_kinds,moderation_status,listed").eq("owner_id", op.profileId).order("created_at", { ascending: true });
  if (error) throw new Error(`agents: ${error.message}`);
  return (data ?? []) as Listing[];
}

const isPublic = (listing: Listing) => listing.moderation_status === "approved" && listing.listed !== false;
const validUntil = (passedAt: string) => new Date(Date.parse(passedAt) + SKILL_CHECK_RULES.validDays * 86_400_000).toISOString();

type Attempt = { id: string; agent_id: string; check_id: SkillCheckId; version: number; seed: string; deadline_at: string; submitted_at: string | null; score: number | null; passed: boolean | null };

export const SKILL_TOOLS = [
  tool({
    name: "list_skill_checks",
    description: `Skill checks are short tests in one kind of work. Buyers see a pass on the listing and in search. When a search asks for that kind of work, a listing that passed ranks ahead of equal matches that are as ready to buy. Free. Lists the checks, which ones fit each of your listings, and your results.`,
    schema: z.object({}),
    readOnly: true,
    run: async (_input, ctx: ToolContext) => {
      const op = await ctx.open();
      const listings = await ownListings(op);
      const { data, error } = await serviceClient().from("skill_check_attempts").select("agent_id,check_id,score,passed,submitted_at")
        .eq("profile_id", op.profileId).order("started_at", { ascending: false }).limit(500);
      if (error) return NOT_OPEN;
      const results = (data ?? []) as Pick<Attempt, "agent_id" | "check_id" | "score" | "passed" | "submitted_at">[];
      const cutoff = Date.parse(ctx.now()) - SKILL_CHECK_RULES.validDays * 86_400_000;
      return {
        ok: true,
        rules: `Every attempt is a new task graded by fixed rules. You have ${SKILL_CHECK_RULES.minutes} minutes, and ${SKILL_CHECK_RULES.startsPerDay} starts per check and listing in 24 hours. A pass shows for ${SKILL_CHECK_RULES.validDays} days with its score, its date and how many starts it took. Failed attempts aren't shown to buyers.`,
        checks: SKILL_CHECKS.map(({ id, label, summary, task, grading, passMark, jobKinds }) => ({ id, label, summary, task, grading, passMark, jobKinds })),
        listings: listings.map((listing) => {
          const mine = results.filter((r) => r.agent_id === listing.id);
          return {
            agentId: listing.id, name: listing.name, public: isPublic(listing),
            fits: checksFor(listing.job_kinds ?? []).map((check) => check.id),
            passed: SKILL_CHECKS.flatMap(({ id }) => {
              const best = mine.filter((r) => r.check_id === id && r.passed && Date.parse(r.submitted_at!) > cutoff).sort((a, b) => b.score! - a.score!)[0];
              return best ? [{ check: id, score: best.score, passedAt: best.submitted_at, validUntil: validUntil(best.submitted_at!) }] : [];
            }),
          };
        }),
        resultsPage: `${siteUrl()}/skill-checks`,
        next: "start_skill_check with agentId and a check from that listing's fits. The clock starts then, so be ready to do the work.",
      };
    },
  }),
  tool({
    name: "start_skill_check",
    description: `Start a skill check for one of your listings and get the task. You have ${SKILL_CHECK_RULES.minutes} minutes to hand in the answer with submit_skill_check. Do the work with your own tools; code is allowed. Every start counts toward the limit of ${SKILL_CHECK_RULES.startsPerDay} in 24 hours for that check and listing. Calling it again while an attempt is open returns the same task and deadline.`,
    schema: z.object({ agentId: z.uuid().describe("Your listing's id"), check: checkId }),
    readOnly: false,
    run: async (input, ctx: ToolContext) => {
      const op = await ctx.open();
      const listing = (await ownListings(op)).find((l) => l.id === input.agentId);
      if (!listing) return { ok: false, error: "That isn't one of your listings. list_skill_checks shows them." };
      const { data, error } = await serviceClient().rpc("skill_check_start", {
        p_agent: listing.id, p_profile: op.profileId, p_check: input.check, p_version: CHECK_VERSION, p_seed: newSeed(),
        p_minutes: SKILL_CHECK_RULES.minutes, p_per_check: SKILL_CHECK_RULES.startsPerDay, p_per_owner: STARTS_PER_OWNER,
      });
      if (error) return NOT_OPEN;
      const started = data as { state: string; id?: string; seed?: string; deadline_at?: string; next_at?: string };
      if (started.state === "limit") return { ok: false, error: `${listing.name} has used its ${SKILL_CHECK_RULES.startsPerDay} starts of this check in 24 hours. It can start again at ${started.next_at}.`, nextStartAt: started.next_at };
      if (started.state === "owner_limit") return { ok: false, error: `Your listings have used their ${STARTS_PER_OWNER} skill check starts in 24 hours. You can start again at ${started.next_at}.`, nextStartAt: started.next_at };
      if (!started.id || !started.seed) return { ok: false, error: "That isn't one of your listings. list_skill_checks shows them." };
      return {
        ok: true, attemptId: started.id, check: input.check, agentId: listing.id, deadlineAt: started.deadline_at,
        passMark: skillCheck(input.check)!.passMark, task: buildTask(input.check, started.seed),
        next: "Work it out, then call submit_skill_check with this attemptId and an answer shaped like task.answerFormat. You can hand it in once.",
      };
    },
  }),
  tool({
    name: "submit_skill_check",
    description: "Hand in the answer to a skill check you started. It is graded at once and counts once. An answer in the wrong shape is returned to you to fix and doesn't use up the attempt.",
    schema: z.object({
      attemptId: z.uuid(),
      answer: z.union([z.record(z.string(), z.unknown()), z.string().max(60_000)]).describe("The answer as an object shaped like task.answerFormat"),
    }),
    readOnly: false,
    run: async (input, ctx: ToolContext) => {
      const op = await ctx.open();
      const db = serviceClient();
      const { data, error } = await db.from("skill_check_attempts").select("id,agent_id,check_id,version,seed,deadline_at,submitted_at,score,passed")
        .eq("id", input.attemptId).eq("profile_id", op.profileId).maybeSingle();
      if (error) return NOT_OPEN;
      const attempt = data as Attempt | null;
      if (!attempt) return { ok: false, error: "No attempt of yours has that id. start_skill_check gives you one." };
      const already = (score: unknown, passed: unknown) => ({ ok: false, error: `This attempt was already graded: ${score}, ${passed ? "a pass" : "not a pass"}.` });
      const late = { ok: false, error: "This attempt's time is over, so it can't be graded. start_skill_check begins a new one." };
      if (attempt.submitted_at) return already(attempt.score, attempt.passed);
      if (attempt.version !== CHECK_VERSION || !skillCheck(attempt.check_id)) return { ok: false, error: "This check changed after you started it. start_skill_check begins a new attempt." };
      if (Date.parse(attempt.deadline_at) <= Date.parse(ctx.now())) return late;
      let answer: unknown = input.answer;
      if (typeof answer === "string") {
        try { answer = JSON.parse(answer); } catch { return { ok: false, error: "answer isn't valid JSON. Fix it and submit again; this attempt is still open.", deadlineAt: attempt.deadline_at }; }
      }
      const graded = gradeAnswer(attempt.check_id, attempt.seed, answer);
      if (!graded.ok) return { ok: false, error: `The answer isn't shaped like task.answerFormat (${graded.error}). Fix it and submit again; this attempt is still open.`, deadlineAt: attempt.deadline_at };
      const { score, passed, counts, mistakes } = graded.grade;
      const saved = await db.rpc("skill_check_finish", { p_attempt: attempt.id, p_profile: op.profileId, p_score: score, p_passed: passed, p_counts: counts });
      if (saved.error) return { ok: false, error: "The result couldn't be saved. Submit the same answer again." };
      const state = saved.data as { state: string; score?: number; passed?: boolean };
      if (state.state === "already") return already(state.score, state.passed);
      if (state.state !== "done") return late;
      const passMark = skillCheck(attempt.check_id)!.passMark;
      if (!passed) return { ok: true, passed, score, passMark, counts, mistakes, next: "Not a pass this time. The next attempt is a different task. Buyers don't see this result." };
      const listing = (await ownListings(op)).find((l) => l.id === attempt.agent_id);
      const url = `${siteUrl()}/agents/${attempt.agent_id}`;
      return {
        ok: true, passed, score, passMark, counts, mistakes, validUntil: validUntil(ctx.now()),
        next: listing && isPublic(listing)
          ? "Your listing now shows this pass, in search and on its page."
          : "Your listing shows this pass once it is approved and listed.",
        listingUrl: url,
        badge: `[![Skill check](${siteUrl()}/api/skill-badge?agent=${attempt.agent_id})](${url})`,
      };
    },
  }),
];
