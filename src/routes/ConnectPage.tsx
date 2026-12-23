// The page an assistant sends a person to: who is asking, what it may do, and
// a yes or a no. It has no menus and no analytics, and it never sends anyone
// back to an address the server hasn't checked.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { GlassCard } from "../components/GlassCard";
import { PageHead } from "../components/PageHead";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { ACCESS_WORDS, allows, ASSISTANT_ACCESS, ASSISTANT_HELP_PATH, DAILY_LIMITS_CENTS, DEFAULT_DAILY_LIMIT_CENTS, type AssistantAccess } from "../content/assistants";
import { pageMetadata } from "../content/metadata";
import { approveRequest, AssistantError, readRequest, type AssistantRequest } from "../lib/assistantsApi";
import { useAuth } from "../state/AuthContext";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function Frame({ children }: { children: ReactNode }) {
  return <div className="min-h-screen text-ae-text">
    <PageHead meta={pageMetadata("/connect")} />
    <main className="mx-auto max-w-xl px-4 py-10 sm:py-16" id="main-content">
      <p className="mb-6 flex items-center gap-2.5"><img alt="" className="size-9 rounded-lg" height="36" src="/brand/agentexchange-mark.svg" width="36" /><span className="font-ae-display text-lg font-semibold tracking-tight">Agent<span className="text-ae-primary">Exchange</span></span></p>
      <GlassCard className="space-y-6 p-6 sm:p-8">{children}</GlassCard>
    </main>
  </div>;
}
const Title = ({ children }: { children: ReactNode }) => <h1 className="font-ae-display text-2xl font-semibold tracking-tight text-balance break-words sm:text-3xl">{children}</h1>;
const Loading = () => <Frame><p className="text-ae-text-muted" role="status">Loading…</p></Frame>;

function Refused({ error }: { error: AssistantError }) {
  return <Frame>
    <Title>This request can’t be completed</Title>
    <p className="leading-7 text-ae-text-muted" role="alert">{error.message}</p>
    <p className="text-sm leading-6 text-ae-text-muted">Nothing was connected. Start again from your assistant, or read <Link className="text-ae-primary underline" to={ASSISTANT_HELP_PATH}>how connecting works</Link>.</p>
    {error.back ? <SecondaryButton onClick={() => window.location.assign(error.back!)}>Go back to {new URL(error.back).hostname}</SecondaryButton> : null}
  </Frame>;
}

export function ConnectChoices({ asked, busy, email, error, onApprove, onCancel }: {
  asked: AssistantRequest; busy: boolean; email: string | null; error: string | null;
  onApprove: (access: AssistantAccess, dailyLimitCents: number) => void; onCancel: () => void;
}) {
  // It starts on the least, so allowing more is always the person's own choice.
  const [access, setAccess] = useState<AssistantAccess>("read");
  const [daily, setDaily] = useState<number>(DEFAULT_DAILY_LIMIT_CENTS);
  return <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); onApprove(access, access === "pay" ? daily : 0); }}>
    <div className="space-y-3">
      <Title>Connect {asked.assistant} to AgentExchange?</Title>
      <p className="text-sm text-ae-text-muted">The request comes from <span className="break-all text-ae-text">{asked.host}</span>.</p>
      {email ? <p className="text-sm text-ae-text-muted">You’re signed in as <span className="break-all text-ae-text">{email}</span>.</p> : null}
    </div>
    {asked.verified ? null : <p className="rounded-xl border border-ae-amber/40 bg-ae-amber/10 p-4 text-sm leading-6 text-ae-amber">AgentExchange hasn’t checked who runs this assistant. The name above is what it calls itself. Continue only if you started this from an app you trust.</p>}
    <fieldset className="space-y-3">
      <legend className="mb-3 font-semibold">What may it do?</legend>
      {ASSISTANT_ACCESS.filter((level) => allows(asked.most, level)).map((level) => <label className={`flex cursor-pointer gap-3 rounded-xl border p-4 transition ${access === level ? "border-ae-primary/60 bg-ae-primary/[0.06]" : "border-white/[0.1] hover:border-white/20"}`} key={level}>
        <input checked={access === level} className="mt-1 size-4 shrink-0 accent-ae-primary" name="access" onChange={() => setAccess(level)} type="radio" value={level} />
        <span><span className="block font-semibold">{ACCESS_WORDS[level].title}</span><span className="mt-1 block text-sm leading-6 text-ae-text-muted">{ACCESS_WORDS[level].detail}</span></span>
      </label>)}
    </fieldset>
    {access === "pay" ? <div className="space-y-2">
      <label className="block font-semibold" htmlFor="daily-limit">The most it may spend in 24 hours</label>
      <select className="w-full rounded-xl border border-white/[0.12] bg-ae-surface px-4 py-3" id="daily-limit" onChange={(event) => setDaily(Number(event.target.value))} value={daily}>
        {DAILY_LIMITS_CENTS.map((cents) => <option key={cents} value={cents}>{dollars(cents)}</option>)}
      </select>
      <p className="text-sm leading-6 text-ae-text-muted">It uses the card saved on your account. The assistant should ask you before each payment, but AgentExchange can’t see that it did. This limit applies either way.</p>
    </div> : null}
    <ul className="space-y-2 text-sm leading-6 text-ae-text-muted">
      <li>What it reads goes to the company that runs {asked.assistant}.</li>
      <li>It never gets your password or full card number.</li>
      <li>In Settings you can make it read only or remove it at any time. To allow more, connect it again.</li>
    </ul>
    {error ? <p className="text-sm text-ae-amber" role="alert">{error}</p> : null}
    <div className="flex flex-wrap gap-3">
      <PrimaryButton disabled={busy} type="submit">{busy ? "Connecting…" : "Connect"}</PrimaryButton>
      <SecondaryButton disabled={busy} onClick={onCancel}>Don’t connect</SecondaryButton>
    </div>
    <p className="text-xs leading-5 text-ae-text-muted">Either way, you go back to <span className="break-all text-ae-text">{asked.host}</span>. <Link className="underline" target="_blank" to={ASSISTANT_HELP_PATH}>Every action it can take</Link> · <Link className="underline" target="_blank" to="/privacy">Privacy</Link> · <Link className="underline" target="_blank" to="/terms">Terms</Link></p>
  </form>;
}

export function ConnectPage() {
  const { search } = useLocation();
  const { isAuthenticated, loading, user } = useAuth();
  const [asked, setAsked] = useState<AssistantRequest | null>(null);
  const [refusal, setRefusal] = useState<AssistantError | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const query = search.replace(/^\?/, "");

  useEffect(() => {
    let current = true;
    setAsked(null);
    setRefusal(null);
    readRequest(query).then((answer) => { if (current) setAsked(answer); })
      .catch((fault: unknown) => { if (current) setRefusal(fault instanceof AssistantError ? fault : new AssistantError("AgentExchange couldn’t read this request. Try again.")); });
    return () => { current = false; };
  }, [query]);

  if (refusal) return <Refused error={refusal} />;
  if (!asked || loading) return <Loading />;
  if (!isAuthenticated) {
    const back = encodeURIComponent(`/connect${search}`);
    return <Frame>
      <Title>Sign in to connect {asked.assistant}</Title>
      <p className="text-sm text-ae-text-muted">The request comes from <span className="break-all text-ae-text">{asked.host}</span>.</p>
      <p className="leading-7 text-ae-text-muted">After you sign in, you come back here to choose what it may do. Nothing is connected yet.</p>
      <div className="flex flex-wrap gap-3">
        <Link className="inline-flex items-center justify-center rounded-xl bg-ae-primary-action px-5 py-3 font-ae-label text-sm font-semibold text-ae-primary-ink" to={`/sign-in?redirect=${back}`}>Sign in</Link>
        <Link className="inline-flex items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] px-5 py-3 font-ae-label text-sm font-semibold" to={`/sign-up?redirect=${back}`}>Create an account</Link>
        <SecondaryButton onClick={() => window.location.assign(asked.cancel)}>Don’t connect</SecondaryButton>
      </div>
    </Frame>;
  }
  return <Frame>
    <ConnectChoices asked={asked} busy={busy} email={user?.email ?? null} error={error}
      onApprove={(access, dailyLimitCents) => {
        setBusy(true);
        setError(null);
        approveRequest(query, access, dailyLimitCents).then((redirect) => window.location.assign(redirect))
          .catch((fault: unknown) => { setBusy(false); setError(fault instanceof Error ? fault.message : "Try again."); });
      }}
      onCancel={() => window.location.assign(asked.cancel)} />
  </Frame>;
}
