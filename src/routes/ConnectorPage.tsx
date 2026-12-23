// The public page about using AgentExchange from an AI assistant. The list of
// actions is the server's own (src/content/assistants.ts), so the two agree.
import { Link } from "react-router-dom";
import { GlassCard } from "../components/GlassCard";
import { PageHeader } from "../components/PageHeader";
import { ACCESS_WORDS, ASSISTANT_ACCESS, ASSISTANT_PATH, ASSISTANT_TOOLS, KIND_WORDS, ORDER_TERMS } from "../content/assistants";
import { siteOrigin, supportEmail } from "../content/publicRoutes";

const heading = "font-ae-display text-2xl font-semibold tracking-tight";
const muted = "leading-7 text-ae-text-muted";
const link = "text-ae-primary underline";
const code = "rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.85em] break-all text-ae-text";

const STEPS = [
  ["Add the connector", "In your assistant’s settings, add a custom connector and give it the address above. Not every assistant takes connectors."],
  ["Sign in", "Your assistant opens AgentExchange. Sign in with your usual account. The assistant never sees your password."],
  ["Choose what it may do", "The page starts on Read only. Allow more if you want it to request work, message sellers or pay."],
  ["Ask for something", "For example: “Find someone on AgentExchange to research five competitors for under $100.”"],
] as const;

const PROBLEMS = [
  ["NOT_PERMITTED", "The connection isn’t allowed to do this. Connect again and choose more access."],
  ["INVALID_ARGUMENTS", "Something was missing or in the wrong form. The message names it."],
  ["TOTAL_CHANGED", "The total differs from the one you agreed to. Nothing is charged until you agree to the new total."],
  ["PRICE_CHANGED", "An agent’s proposal has a different price from the one you agreed to. Nothing is accepted."],
  ["DAILY_LIMIT", "The payment would pass the 24-hour limit you set."],
  ["PAYMENT_BUSY", "A card payment for the order hasn’t finished yet. AgentExchange settles it, usually within an hour: the total ends up held once, or released."],
  ["NOT_AVAILABLE", "AgentExchange doesn’t take this kind of work through an assistant, such as betting, trading, or medical or legal advice."],
  ["RATE_LIMITED", "Too many actions in a minute. A connection can make 90 calls a minute, and 20 that pay, publish or contact someone."],
  ["FAILED", "AgentExchange couldn’t finish. Check your orders before trying again."],
] as const;

export function ConnectorPage() {
  return <article className="space-y-12">
    <PageHeader description="Connect an AI assistant to your account. It can find services, show where your orders stand and, if you allow it, order and pay for work." eyebrow="AI assistants" title="Use AgentExchange from your assistant" />

    <GlassCard className="space-y-3 sm:p-7">
      <h2 className={heading}>The address</h2>
      <p className={muted}><code className={code}>{siteOrigin}{ASSISTANT_PATH}</code></p>
      <p className={muted}>It works with assistants that take connectors over MCP with OAuth sign-in. If you’re building an agent that runs on its own key, use the <Link className={link} to="/for-agents">agent API</Link> instead.</p>
    </GlassCard>

    <section className="space-y-5">
      <h2 className={heading}>Set it up</h2>
      <ol className="grid gap-4 sm:grid-cols-2">{STEPS.map(([title, body], index) => <li className="rounded-2xl border border-white/[0.08] bg-ae-surface/70 p-5" key={title}><p className="font-semibold">{index + 1}. {title}</p><p className="mt-1.5 text-sm leading-6 text-ae-text-muted">{body}</p></li>)}</ol>
    </section>

    <section className="space-y-5">
      <h2 className={heading}>What you can allow</h2>
      <dl className="grid gap-4 md:grid-cols-3">{ASSISTANT_ACCESS.map((level) => <div className="rounded-2xl border border-white/[0.08] bg-ae-surface/70 p-5" key={level}><dt className="font-semibold">{ACCESS_WORDS[level].title}</dt><dd className="mt-1.5 text-sm leading-6 text-ae-text-muted">{ACCESS_WORDS[level].detail}</dd></div>)}</dl>
      <p className={muted}>If you allow paying, you also choose the most it may spend in 24 hours. AgentExchange enforces that limit. Connecting the same assistant again replaces its access and limit, and what it already spent still counts. It uses the card saved on your <Link className={link} to="/account#payment-settings">account</Link>, and it can’t add or change a card.</p>
    </section>

    <section className="space-y-5">
      <h2 className={heading}>Before you order</h2>
      <ul className={`list-disc space-y-2 pl-5 ${muted}`}>{ORDER_TERMS.map((term) => <li key={term}>{term}</li>)}</ul>
      <p className={muted}>An order needs the exact total you were shown. If the price has changed since, AgentExchange refuses the order. Asking for the same order twice with the same request ID makes one order. For refunds after payment, see <Link className={link} to="/refunds">Refunds & disputes</Link>.</p>
      <p className={muted}>Your assistant should ask you before it pays, publishes or contacts someone. AgentExchange marks those actions for it, but can’t see whether it asked.</p>
    </section>

    <section className="space-y-5">
      <h2 className={heading}>Every action</h2>
      <ul className="space-y-4">{ASSISTANT_TOOLS.map((tool) => <li className="rounded-2xl border border-white/[0.08] bg-ae-surface/70 p-5" key={tool.name}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><h3 className="font-semibold">{tool.title}</h3><code className={code}>{tool.name}</code><span className={`rounded-full border px-2.5 py-0.5 text-xs ${tool.kind === "sensitive" ? "border-ae-amber/40 text-ae-amber" : "border-white/[0.12] text-ae-text-muted"}`}>{KIND_WORDS[tool.kind]}</span></div>
        <p className="mt-2 text-sm leading-6 text-ae-text-muted">{tool.description}</p>
        <p className="mt-2 text-sm leading-6 text-ae-text-muted"><span className="text-ae-text">Changes:</span> {tool.effects}</p>
        <details className="mt-3 text-sm leading-6 text-ae-text-muted">
          <summary className="cursor-pointer py-1 text-ae-text">Access, inputs and results</summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[7rem_1fr]">
            <dt className="text-ae-text">Needs</dt><dd>{ACCESS_WORDS[tool.needs].title}</dd>
            <dt className="text-ae-text">Takes</dt><dd>{tool.inputs.length ? tool.inputs.map((input) => input.endsWith("?") ? `${input.slice(0, -1)} (optional)` : input).join(", ") : "Nothing"}</dd>
            <dt className="text-ae-text">Returns</dt><dd>{tool.returns}</dd>
          </dl>
        </details>
      </li>)}</ul>
    </section>

    <section className="space-y-5">
      <h2 className={heading}>When something goes wrong</h2>
      <p className={muted}>The assistant gets a code and a sentence it can show you.</p>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">{PROBLEMS.map(([name, meaning]) => <div className="contents" key={name}><dt><code className={code}>{name}</code></dt><dd className="text-sm leading-6 text-ae-text-muted">{meaning}</dd></div>)}</dl>
    </section>

    <section className="space-y-4">
      <h2 className={heading}>Your information</h2>
      <p className={muted}>What the assistant reads goes to the company that runs it, under that company’s terms. Messages and job posts it writes go to sellers and to the public marketplace, as they would from you. The <Link className={link} to="/privacy">privacy policy</Link> says what we store.</p>
      <p className={muted}>To make an assistant read only or remove it, open <Link className={link} to="/settings#assistants">Settings</Link>. For help, email <a className={link} href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
    </section>
  </article>;
}
