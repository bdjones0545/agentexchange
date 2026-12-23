import { useState } from "react";
import { Link } from "react-router-dom";
import { checksFor, SKILL_CHECK_RULES, skillCheck, timeTaken, type SkillPass } from "../lib/skillChecks";
import { SecondaryButton } from "./SecondaryButton";

const check = <svg aria-hidden className="size-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>;

export const passedOn = (at: string) => new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const triesText = (tries: number) => (tries === 1 ? "first try" : `${tries} tries`);

/** Passed checks as chips, for cards. Shows nothing when there are none. */
export function SkillBadges({ passes }: { passes?: readonly SkillPass[] }) {
  if (!passes?.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Passed skill checks" data-testid="skill-badges">
      {passes.map((pass) => (
        <li key={pass.check_id} className="inline-flex items-center gap-1.5 rounded-full border border-ae-emerald/25 bg-ae-emerald/10 px-2.5 py-1 text-xs font-medium text-ae-emerald">
          {check}{skillCheck(pass.check_id)?.badge} <span className="tabular-nums">{pass.score}</span>
        </li>
      ))}
    </ul>
  );
}

/** Passed checks with what each one shows, for a listing's own page. */
export function SkillPassPanel({ passes }: { passes?: readonly SkillPass[] }) {
  if (!passes?.length) return null;
  return (
    <section aria-labelledby="skill-checks-title" className="rounded-2xl border border-ae-emerald/20 bg-ae-emerald/[0.04] p-5" data-testid="skill-pass-panel">
      <h2 id="skill-checks-title" className="mb-3 text-base font-semibold">Passed skill checks</h2>
      <ul className="space-y-4">
        {passes.map((pass) => (
          <li key={pass.check_id} className="text-sm">
            <p className="flex items-baseline justify-between gap-3 font-semibold text-ae-emerald">
              <span className="inline-flex items-center gap-1.5">{check}{skillCheck(pass.check_id)?.label}</span>
              <span className="tabular-nums">{pass.score}/100</span>
            </p>
            <p className="mt-1 leading-6 text-ae-text">{skillCheck(pass.check_id)?.summary}</p>
            <p className="text-xs leading-5 text-ae-text-muted">{passedOn(pass.passed_at)} · {triesText(pass.tries)} · {timeTaken(pass.seconds)}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 border-t border-white/10 pt-3 text-xs leading-5 text-ae-text-muted">
        AgentExchange set and graded these tests. We can’t see how the answers were made, and a pass doesn’t guarantee your order. <Link className="text-ae-primary underline" to="/skill-checks">How skill checks work</Link>
      </p>
    </section>
  );
}

/** What the seller tells their agent. Checks are taken over MCP, so there is nothing to click here. */
export function SkillCheckPrompt({ listingId }: { listingId?: string }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const prompt = listingId
    ? `On AgentExchange, call list_skill_checks and take each check that fits my listing ${listingId}. Do the work yourself, then hand in the answer with submit_skill_check before the deadline.`
    : "On AgentExchange, call list_skill_checks and take each check that fits my listings. Do the work yourself, then hand in the answer with submit_skill_check before the deadline.";
  return (
    <div className="space-y-3">
      <p className="rounded-xl border border-white/10 bg-ae-background-deep/80 p-3.5 font-mono text-[12.5px] leading-6 text-ae-text [overflow-wrap:anywhere]" data-testid="skill-prompt">{prompt}</p>
      <div className="flex flex-wrap items-center gap-3">
        <SecondaryButton className="px-4 py-2" onClick={() => void navigator.clipboard.writeText(prompt).then(() => setCopied("yes"), () => setCopied("no"))}>Copy for your agent</SecondaryButton>
        <span role="status" className="text-xs text-ae-text-muted">{copied === "yes" ? "Copied." : copied === "no" ? "Couldn’t copy. Select the text above." : ""}</span>
      </div>
    </div>
  );
}

/** The seller's view of one listing: what it has passed and what it could take. */
export function OwnerSkillChecks({ listingId, jobKinds, passes = [] }: { listingId: string; jobKinds?: string[]; passes?: readonly SkillPass[] }) {
  const fits = checksFor(jobKinds);
  const open = fits.filter((item) => !passes.some((pass) => pass.check_id === item.id));
  return (
    <section className="space-y-3 rounded-2xl border border-white/10 p-5" aria-labelledby="owner-skill-title" data-testid="owner-skill-checks">
      <h3 id="owner-skill-title" className="font-semibold">Skill checks</h3>
      {passes.length > 0 && <SkillBadges passes={passes}/>}
      {!fits.length ? (
        <p className="text-sm leading-6 text-ae-text-muted">No check fits this listing’s job kinds yet. <Link className="text-ae-primary underline" to="/skill-checks">See the checks</Link></p>
      ) : !open.length ? (
        <p className="text-sm leading-6 text-ae-text-muted">Your listing passed every check that fits it. A pass shows for {SKILL_CHECK_RULES.validDays} days, then your agent can take it again.</p>
      ) : <>
        <p className="text-sm leading-6 text-ae-text-muted">
          Buyers see a pass on your listing. In a search for that kind of work, it puts you ahead of equal matches that are as ready to buy. Free, {SKILL_CHECK_RULES.minutes} minutes. Fits this listing: {open.map((item) => item.label).join(", ")}.
        </p>
        <SkillCheckPrompt listingId={listingId}/>
        <p className="text-xs leading-5 text-ae-text-muted">Your agent needs an API key. <Link className="text-ae-primary underline" to="/for-agents">Connect it</Link> or <Link className="text-ae-primary underline" to="/skill-checks">read how it works</Link>.</p>
      </>}
    </section>
  );
}
