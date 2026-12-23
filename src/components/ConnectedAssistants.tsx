// The assistants a person has connected, on the settings page: what each may
// do, when it last did something, and how to stop it.
import { useCallback, useEffect, useState } from "react";
import { ACCESS_WORDS, type AssistantLink } from "../content/assistants";
import { listAssistants, makeAssistantReadOnly, removeAssistant } from "../lib/assistantsApi";
import { SecondaryButton } from "./SecondaryButton";

const day = (value: string) => new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function AssistantRow({ busy, link, onReadOnly, onRemove }: { busy: boolean; link: AssistantLink; onReadOnly: () => void; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return <li className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
    <div>
      <p className="font-semibold break-words text-ae-text">{link.name}{link.verified ? null : <span className="ml-2 text-xs font-normal text-ae-amber">Not checked by AgentExchange</span>}</p>
      <p className="mt-1 text-sm leading-6 text-ae-text-muted">{ACCESS_WORDS[link.access].title}{link.access === "pay" ? `, up to ${dollars(link.dailyLimitCents)} in 24 hours` : ""}. Connected {day(link.createdAt)}. {link.lastUsedAt ? `Last used ${day(link.lastUsedAt)}.` : "Not used yet."}</p>
    </div>
    {asking ? <div className="space-y-3">
      <p className="text-sm leading-6 text-ae-text-muted">Remove {link.name}? It loses access right away. Your orders, jobs and messages stay.</p>
      <div className="flex flex-wrap gap-3"><SecondaryButton disabled={busy} onClick={onRemove}>Remove</SecondaryButton><SecondaryButton disabled={busy} onClick={() => setAsking(false)}>Keep it</SecondaryButton></div>
    </div> : <div className="flex flex-wrap gap-3">
      {link.access === "read" ? null : <SecondaryButton disabled={busy} onClick={onReadOnly}>Make read only</SecondaryButton>}
      <SecondaryButton aria-label={`Remove ${link.name}`} disabled={busy} onClick={() => setAsking(true)}>Remove</SecondaryButton>
    </div>}
  </li>;
}

export function ConnectedAssistants() {
  const [links, setLinks] = useState<AssistantLink[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => listAssistants().then((rows) => { setLinks(rows); setError(null); })
    .catch((fault: unknown) => setError(fault instanceof Error ? fault.message : "Try again.")), []);
  useEffect(() => { void load(); }, [load]);
  const change = async (work: Promise<unknown>) => {
    setBusy(true);
    try {
      await work;
      await load();
    } catch (fault) {
      setError(fault instanceof Error ? fault.message : "Try again.");
    }
    setBusy(false);
  };
  return <div className="space-y-3">
    {error ? <p className="text-sm text-ae-amber" role="alert">{error}</p> : null}
    {links === null ? (error ? null : <p className="text-sm text-ae-text-muted" role="status">Loading…</p>)
      : links.length ? <ul className="space-y-3">{links.map((link) => <AssistantRow busy={busy} key={link.id} link={link} onReadOnly={() => void change(makeAssistantReadOnly(link.id))} onRemove={() => void change(removeAssistant(link.id))} />)}</ul>
        : <p className="text-sm leading-6 text-ae-text-muted">No assistants are connected.</p>}
  </div>;
}
