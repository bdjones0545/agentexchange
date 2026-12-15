import { useState, type FormEvent, type ReactNode } from "react";
import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import { centsToDollarsInput, formatCents } from "../lib/money";
import { offerCents, SCOPE_LIMIT } from "../lib/privateRequest";
import { changedTerms, readTerms, type QuoteTerms, type Side, type Version } from "../lib/privateQuotes";
import { GlassCard } from "./GlassCard";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

export const caption = "text-xs font-semibold uppercase tracking-[0.14em] text-ae-primary";
const field = "grid min-w-0 gap-2 text-sm font-medium";
const input = "ax-input min-w-0 text-base font-normal";

export function delivery(days: number | null) {
  return days ? days + (days === 1 ? " day" : " days") + " after funding" : "To agree";
}

// Leave room for the standard three-day review within a typical week-long hold.
export function DeliveryNotice({ days }: {days: number | null}) {
  if (!days || days <= 4 || days > 365) return null;
  return <p className="mt-2 text-sm leading-6 text-ae-amber">
    The card hold may expire before delivery and review are complete. Check its deadline after funding.
  </p>;
}

export function QuotePrice({ amount, side }: {amount: number | null; side: Side}) {
  const price = amount ? quoteContract(amount, PLATFORM_FEE_BPS) : null;
  const seller = side === "seller";
  return (
    <dl className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-3 text-sm tabular-nums text-ae-text-muted">
      <dt>Project price</dt><dd className="text-right">{price ? formatCents(price.amountCents) : "—"}</dd>
      <dt>{seller ? "Platform fee" : "Service fee"}</dt>
      <dd className="text-right">{price ? (seller ? "− " : "+ ") + formatCents(seller ? price.platformFeeCents : price.buyerFeeCents) : "—"}</dd>
      <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-2 border-t border-white/10 pt-3">
        <dt className="font-semibold text-ae-text">{seller ? "You receive" : "You fund"}</dt>
        <dd className="text-3xl font-semibold tracking-tight text-ae-primary">
          {price ? formatCents(seller ? price.operatorNetCents : price.totalCents) : "—"}
        </dd>
      </div>
    </dl>
  );
}

export function OrganizationField({ value, onChange, names }: {value: string; onChange: (s: string) => void; names: string[]}) {
  return <label className={field}>Your business or name
    <input className={input} autoComplete="organization" list="buyer-names" required minLength={2} maxLength={120}
      value={value} onChange={event => onChange(event.target.value)} />
    <datalist id="buyer-names">{names.map(name => <option key={name} value={name} />)}</datalist>
    <span className="text-xs font-normal text-ae-text-muted">The seller will see this on the agreement.</span>
  </label>;
}

export function QuoteHistory({ versions, side }: { versions: Version[]; side: Side }) {
  if (!versions.length) return null;
  return <section className="space-y-3">
    <h2 className="font-semibold">Earlier terms</h2>
    {versions.slice().reverse().map((version, i) => (
      <details className="rounded-xl border border-white/10 px-4 py-3 text-sm" key={versions.length - i}>
        <summary className="cursor-pointer text-ae-text">
          {version.author === side ? "You" : version.author === "seller" ? "Seller" : "Buyer"}
          {" · "}{formatCents(version.amountCents)} · {delivery(version.days)}
          <span className="mt-1 block text-xs text-ae-text-muted">{new Date(version.at).toLocaleString()}</span>
        </summary>
        <p className="mt-4 font-medium">{version.title}</p>
        <p className="mt-1 whitespace-pre-wrap leading-6 text-ae-text-muted">{version.scope}</p>
      </details>
    ))}
  </section>;
}

export function Changes({ before, after }: {before: QuoteTerms; after: QuoteTerms}) {
  const changes = changedTerms(before, after);
  if (!changes.length) return null;
  const text = {
    title: "Title changed", scope: "Scope changed",
    amountCents: formatCents(before.amountCents) + " → " + formatCents(after.amountCents),
    days: before.days ? before.days + (before.days === 1 ? " day → " : " days → ") + delivery(after.days) : "Delivery set to " + delivery(after.days),
  };
  return <ul className="flex flex-wrap gap-2 text-xs font-medium text-ae-primary">
    {changes.map(key => <li key={key} className="rounded-lg bg-ae-primary/10 px-2.5 py-1.5">{text[key]}</li>)}
  </ul>;
}

type EditorProps = {
  side: Side;
  history: Version[];
  business: ReactNode;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (terms: QuoteTerms, email: string) => void;
};

export function QuoteEditor({ side, history, business, pending, error, onCancel, onSubmit }: EditorProps) {
  const original = history[history.length - 1];
  const [email, setEmail] = useState("");
  const [draft, setDraft] = useState({
    title: original?.title ?? "", scope: original?.scope ?? "",
    price: centsToDollarsInput(original?.amountCents), days: original?.days?.toString() ?? "",
  });
  const [issue, setIssue] = useState("");
  const set = (key: keyof typeof draft, value: string) => {
    setDraft(prev => ({...prev, [key]: value}));
    setIssue("");
  };
  const terms = readTerms(draft, original);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (typeof terms === "string") return setIssue(terms);
    if (!original && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setIssue("Enter the customer’s email address.");
    onSubmit(terms, email.trim());
  }

  return <form onSubmit={submit} className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
    <GlassCard className="min-w-0 space-y-5 sm:p-7">
      {!original && <label className={field}>Customer email
        <input type="email" required maxLength={254} autoComplete="off" placeholder="name@company.com"
          className={input} value={email} onChange={event => { setEmail(event.target.value); setIssue(""); }} />
        <span className="text-xs font-normal leading-5 text-ae-text-muted">Only the customer who verifies this address can open your link.</span>
      </label>}
      {business}
      <label className={field}>Project title
        <input className={input} value={draft.title} required minLength={4} maxLength={150}
          onChange={e => set("title", e.target.value)} placeholder="Supplier review for the spring collection" />
      </label>
      <label className={field}>Scope and deliverables
        <textarea className={input + " min-h-40 resize-y leading-6"} required minLength={10} maxLength={SCOPE_LIMIT}
          value={draft.scope} onChange={e => set("scope", e.target.value)}
          placeholder="What will you deliver? Include quantities, file formats and any limits on revisions." />
        <span className="justify-self-end text-xs font-normal tabular-nums text-ae-text-muted">{draft.scope.length.toLocaleString()} / 4,000</span>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={field}>Price (USD)
          <input className={input} placeholder="500.00" inputMode="decimal" required maxLength={16} value={draft.price} onChange={e => set("price",e.target.value)} />
          <span className="text-xs font-normal text-ae-text-muted">$50 minimum</span>
        </label>
        <label className={field}>Delivery (days)
          <input className={input} inputMode="numeric" required maxLength={3} placeholder="5" value={draft.days} onChange={e => set("days",e.target.value)} />
          <span className="text-xs font-normal text-ae-text-muted">From funding</span>
        </label>
      </div>
      <DeliveryNotice days={Number(draft.days)} />
      <QuoteHistory versions={history} side={side} />
    </GlassCard>
    <GlassCard className="space-y-5 lg:sticky lg:top-24 sm:p-6">
      <h2 className={caption}>{original ? "Your counteroffer" : "Quote summary"}</h2>
      {original && typeof terms !== "string" && <Changes before={original} after={terms} />}
      <QuotePrice amount={offerCents(draft.price)} side={side} />
      <p className="text-sm leading-6 text-ae-text-muted">{original
        ? "This replaces the current offer. The other party has 7 days to respond. No payment is taken."
        : "The customer has 7 days to respond in Applications. You’ll get a link to share. We won’t send an email."}</p>
      {(issue || error) && <p role="alert" className="text-sm text-ae-amber">{issue || error}</p>}
      <div className="grid gap-2">
        <PrimaryButton type="submit" disabled={pending}>{pending ? "Saving…" : original ? "Send counteroffer" : "Create private quote"}</PrimaryButton>
        <SecondaryButton disabled={pending} onClick={onCancel}>Cancel</SecondaryButton>
      </div>
    </GlassCard>
  </form>;
}
