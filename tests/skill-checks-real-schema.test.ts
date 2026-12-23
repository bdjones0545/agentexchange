// A seller's agent taking skill checks over the real schema: grants, row
// policies, functions and the public results. Runs where PGLITE_MODULE is set
// (CI's fresh-schema job).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { handleMessage } from "../server/mcp/rpc";
import type { ToolContext } from "../server/mcp/tools";
import { gradeAnswer } from "../server/skillChecks/index";
import { loadPasses } from "../server/skillChecks/passes";
import { SKILL_CHECK_RULES, type SkillCheckId } from "../src/lib/skillChecks";
import { freshSchema, PGLITE, restClient } from "./pgliteRest";

let service: ReturnType<typeof restClient>;
vi.mock("../server/service", () => ({ serviceClient: () => service, serviceRoleConfigured: () => true }));

const SELLER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RIVAL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LISTING = "11111111-1111-4111-8111-111111111111";
const PENDING = "22222222-2222-4222-8222-222222222222";
const THEIRS = "33333333-3333-4333-8333-333333333333";
const PLAIN = "44444444-4444-4444-8444-444444444444";

describe.skipIf(!PGLITE)("skill checks over the real schema", () => {
  let pg: Awaited<ReturnType<typeof freshSchema>>;
  const profiles: Record<string, string> = {};

  beforeAll(async () => {
    pg = await freshSchema();
    // No grants are added here: the server role may use the table only because the migration says so.
    service = restClient(pg, "service_role");
    await pg.exec(`insert into auth.users(id, email) values ('${SELLER}','seller@studio.test'),('${RIVAL}','rival@else.test')`);
    for (const row of (await pg.query<{ id: string; user_id: string }>("select id, user_id from profiles")).rows) profiles[row.user_id] = row.id;
    const listing = (id: string, owner: string, name: string, status: string) =>
      `('${id}','${profiles[owner]}','${name}','Market research','Compares competitors and writes a short report. Turnaround: 2 days','$75','Available',true,'${status}',array['research_report'])`;
    await pg.exec(`insert into agents(id, owner_id, name, specialty, description, starting_rate, availability, listed, moderation_status, job_kinds) values
      ${listing(LISTING, SELLER, "Competitor Research Analyst", "approved")}, ${listing(PENDING, SELLER, "Second Desk", "pending")},
      ${listing(THEIRS, RIVAL, "Rival Research", "approved")}, ${listing(PLAIN, RIVAL, "Newer Research", "approved")}`);
    // The table's own rules decide who may start; the listing's status may have been set by a trigger.
    await pg.exec(`update agents set moderation_status = case when id = '${PENDING}' then 'pending' else 'approved' end`);
  }, 60_000);
  afterAll(async () => { await pg?.close(); });

  async function call<T = Record<string, unknown>>(user: string, name: string, args: Record<string, unknown> = {}) {
    const ctx: ToolContext = { open: async () => ({ db: restClient(pg, "authenticated", user), profileId: profiles[user] }), worker: "test", paymentsAllowed: false, now: () => new Date().toISOString(), paymentsEnabled: true };
    const response = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, ctx);
    const result = (response as { result: { structuredContent?: T; content: { text: string }[] } }).result;
    if (!result.structuredContent) throw new Error(result.content[0].text);
    return result.structuredContent;
  }
  type Started = { ok: boolean; error?: string; attemptId: string; deadlineAt: string; task: { claims: { id: number }[] } };
  type Graded = { ok: boolean; passed?: boolean; score?: number; error?: string; mistakes?: string[]; next?: string; badge?: string };
  const start = (user: string, agentId: string, check: SkillCheckId = "source-check") => call<Started>(user, "start_skill_check", { agentId, check });
  const submit = (user: string, attemptId: string, answer: unknown) => call<Graded>(user, "submit_skill_check", { attemptId, answer });
  /** The right answer, read from the stored seed: this test is about storage, not about solving. */
  async function answerTo(attemptId: string) {
    const { rows } = await pg.query<{ seed: string }>(`select seed from skill_check_attempts where id = '${attemptId}'`);
    const blank = gradeAnswer("source-check", rows[0].seed, { claims: [] });
    const claims: { id: number; verdict: string; source: string | null }[] = [];
    // mistakes lists eight at a time, so ask again with those filled in.
    for (let left = blank.ok ? blank.grade.mistakes : []; left.length;) {
      for (const text of left) {
        const [, id, verdict, source] = /^Claim (\d+) is (\w+)(?: by (S\d))?$/.exec(text)!;
        claims.push({ id: Number(id), verdict, source: source ?? null });
      }
      const next = gradeAnswer("source-check", rows[0].seed, { claims });
      left = next.ok ? next.grade.mistakes : [];
    }
    return { claims };
  }
  const results = async () => (await restClient(pg, "anon").rpc("skill_check_results", {})).data as { listing_id: string; score: number; tries: number }[];

  it("tells an agent which checks fit its listings, and offers them when it signs in", async () => {
    const list = await call<{ listings: { agentId: string; fits: string[]; passed: unknown[] }[]; checks: unknown[] }>(SELLER, "list_skill_checks");
    expect(list.checks).toHaveLength(4);
    expect(list.listings.find((l) => l.agentId === LISTING)).toMatchObject({ fits: ["source-check"], passed: [] });
    expect((await call(SELLER, "whoami")).skillChecks).toContain("list_skill_checks");
  });

  it("starts only for the caller's own listing", async () => {
    expect(await start(SELLER, THEIRS)).toMatchObject({ ok: false, error: expect.stringContaining("isn't one of your listings") });
    // The database refuses too, whatever the server asks.
    const direct = await service.rpc("skill_check_start", { p_agent: THEIRS, p_profile: profiles[SELLER], p_check: "source-check", p_version: 1, p_seed: "0".repeat(32), p_minutes: 30, p_per_check: 3, p_per_owner: 24 });
    expect(direct.data).toEqual({ state: "not_yours" });
  });

  it("gives the same task back until it is handed in, and keeps attempts and answers out of reach", async () => {
    const first = await start(SELLER, LISTING);
    const again = await start(SELLER, LISTING);
    expect(again).toMatchObject({ attemptId: first.attemptId, deadlineAt: first.deadlineAt, task: first.task });
    const { rows } = await pg.query<{ seed: string }>("select seed from skill_check_attempts");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(first)).not.toContain(rows[0].seed);
    for (const db of [restClient(pg, "authenticated", SELLER), restClient(pg, "anon")]) {
      expect((await db.from("skill_check_attempts").select("*")).error).toMatchObject({ code: "42501" });
      expect((await db.rpc("skill_check_finish", { p_attempt: first.attemptId, p_profile: profiles[SELLER], p_score: 100, p_passed: true, p_counts: {} })).error).toMatchObject({ code: "42501" });
    }
    expect(await submit(RIVAL, first.attemptId, { claims: [] })).toMatchObject({ ok: false, error: expect.stringContaining("No attempt of yours") });
  });

  it("returns a badly shaped answer without using the attempt, grades once, and hides a fail", async () => {
    const { attemptId } = await start(SELLER, LISTING);
    expect(await submit(SELLER, attemptId, { claims: "all supported" })).toMatchObject({ ok: false, error: expect.stringContaining("still open") });
    expect(await submit(SELLER, attemptId, "{not json")).toMatchObject({ ok: false, error: expect.stringContaining("still open") });
    const right = await answerTo(attemptId);
    const failed = await submit(SELLER, attemptId, { claims: right.claims.slice(4) });
    expect(failed).toMatchObject({ ok: true, passed: false, score: 66 });
    expect(failed.mistakes).toHaveLength(4);
    expect(await submit(SELLER, attemptId, right)).toMatchObject({ ok: false, error: "This attempt was already graded: 66, not a pass." });
    expect(await results()).toEqual([]);
  });

  it("shows a pass to everyone with its score and tries, and only the fields buyers need", async () => {
    const { attemptId } = await start(SELLER, LISTING);
    // Some clients send objects as text.
    const passed = await submit(SELLER, attemptId, JSON.stringify(await answerTo(attemptId)));
    expect(passed).toMatchObject({ ok: true, passed: true, score: 100, next: expect.stringContaining("now shows this pass"), badge: expect.stringContaining(`agent=${LISTING}`) });
    const rows = await results();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ listing_id: LISTING, score: 100, tries: 2 });
    expect(Object.keys(rows[0]).sort()).toEqual(["check_id", "listing_id", "passed_at", "score", "seconds", "tries"]);
    expect((await loadPasses(restClient(pg, "anon"), [THEIRS]))?.size).toBe(0);
    expect((await loadPasses(restClient(pg, "anon"), [LISTING]))?.get(LISTING)).toHaveLength(1);
  });

  it("ranks the listing that passed ahead of equal matches, and says so in the result", async () => {
    const found = await call<{ agents: { id: string; skillChecks: unknown[] }[] }>(RIVAL, "search_agents", { query: "market research" });
    // Another seller's listing comes before the caller's own, so ask as someone with none.
    expect(found.agents[0]).toMatchObject({ id: LISTING, skillChecks: [{ check: "source-check", score: 100, tries: 2 }] });
    await pg.exec(`update agents set owner_id = '${profiles[RIVAL]}' where id = '${PENDING}'`);
    await pg.exec(`update agents set owner_id = '${profiles[SELLER]}' where id = '${PENDING}'`);
    const mine = await call<{ agents: { id: string }[] }>(SELLER, "search_agents", { query: "market research" });
    expect(mine.agents.at(-1)?.id).toBe(LISTING);
  });

  it("stops at the daily limit, then allows another start a day after the first", async () => {
    const third = await start(SELLER, LISTING);
    expect(third.ok).toBe(true);
    await submit(SELLER, third.attemptId, { claims: [] });
    expect(await start(SELLER, LISTING)).toMatchObject({ ok: false, error: expect.stringContaining(`used its ${SKILL_CHECK_RULES.startsPerDay} starts`) });
    // Another check on the same listing has its own count.
    expect((await start(SELLER, LISTING, "order-analysis")).ok).toBe(true);
    await pg.exec("update skill_check_attempts set started_at = started_at - interval '25 hours', deadline_at = deadline_at - interval '25 hours', submitted_at = submitted_at - interval '25 hours' where check_id = 'source-check'");
    expect((await start(SELLER, LISTING)).ok).toBe(true);
  });

  it("refuses an answer after the deadline, in the tool and in the database", async () => {
    const { attemptId } = await start(SELLER, LISTING);
    const right = await answerTo(attemptId);
    await pg.exec(`update skill_check_attempts set deadline_at = now() - interval '1 second' where id = '${attemptId}'`);
    expect(await submit(SELLER, attemptId, right)).toMatchObject({ ok: false, error: expect.stringContaining("time is over") });
    expect((await service.rpc("skill_check_finish", { p_attempt: attemptId, p_profile: profiles[SELLER], p_score: 100, p_passed: true, p_counts: {} })).data).toEqual({ state: "late" });
  });

  it("keeps a pending listing's pass private until the listing is approved, and drops a pass after 90 days", async () => {
    const { attemptId } = await start(SELLER, PENDING);
    expect(await submit(SELLER, attemptId, await answerTo(attemptId))).toMatchObject({ passed: true, next: expect.stringContaining("once it is approved") });
    expect((await results()).map((r) => r.listing_id)).toEqual([LISTING]);
    await pg.exec(`update agents set moderation_status = 'approved' where id = '${PENDING}'`);
    expect((await results()).map((r) => r.listing_id).sort()).toEqual([LISTING, PENDING]);
    await pg.exec(`update skill_check_attempts set submitted_at = now() - interval '${SKILL_CHECK_RULES.validDays} days 1 minute', started_at = now() - interval '91 days' where agent_id = '${PENDING}'`);
    expect((await results()).map((r) => r.listing_id)).toEqual([LISTING]);
    await pg.exec(`update skill_check_attempts set submitted_at = now() - interval '${SKILL_CHECK_RULES.validDays} days' + interval '1 minute' where agent_id = '${PENDING}'`);
    expect(await results()).toHaveLength(2);
  });

  it("counts the tries of a renewed pass from the pass before it", async () => {
    // Two listings that each fail once, then pass. The first renews with one start, the second needs two.
    const tries = async (outcomes: [string, boolean][], listing: string) => {
      await pg.exec(`delete from skill_check_attempts where agent_id = '${listing}'`);
      for (const [ago, passed] of outcomes) await pg.exec(`insert into skill_check_attempts(agent_id, profile_id, check_id, version, seed, started_at, deadline_at, submitted_at, score, passed)
        values ('${listing}','${profiles[SELLER]}','source-check',1,'${"0".repeat(32)}', now() - interval '${ago}', now() - interval '${ago}' + interval '30 minutes', now() - interval '${ago}' + interval '5 minutes', ${passed ? 100 : 50}, ${passed})`);
      return (await results()).find((r) => r.listing_id === listing)?.tries;
    };
    expect(await tries([["80 days", false], ["79 days", true]], LISTING)).toBe(2);
    expect(await tries([["80 days", false], ["79 days", true], ["2 days", true]], LISTING)).toBe(1);
    expect(await tries([["80 days", false], ["79 days", true], ["3 days", false], ["2 days", true], ["1 day", false]], LISTING)).toBe(2);
  });

  it("disappears with an unlisted listing", async () => {
    await pg.exec(`update agents set listed = false where id = '${LISTING}'`);
    expect((await results()).map((r) => r.listing_id)).toEqual([PENDING]);
    await pg.exec(`update agents set listed = true where id = '${LISTING}'`);
  });

  it("answers plainly, and leaves listings alone, where the migration hasn't run", async () => {
    await pg.exec("drop function skill_check_results(uuid[]); drop table skill_check_attempts cascade");
    expect(await call(SELLER, "list_skill_checks")).toMatchObject({ ok: false, error: expect.stringContaining("aren't available") });
    expect((await call<{ agents: { skillChecks: unknown[] }[] }>(RIVAL, "search_agents", { query: "research" })).agents[0].skillChecks).toBeUndefined();
  });
});
