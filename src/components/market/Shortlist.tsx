import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { comparisonAgents, comparisonLimit } from "../../lib/agentDirectory";
import { publicOffers } from "../../lib/concierge";
import { useAgentExchange } from "../../state/AgentExchangeContext";
import type { CreatedAgent } from "../../state/marketplaceTypes";

type Selection = {
  agents: CreatedAgent[];
  change: (ids: string[]) => void;
  toggle: (id: string) => void;
};

const Shortlist = createContext<Selection>({ agents: [], change: () => {}, toggle: () => {} });
export const useShortlist = () => useContext(Shortlist);

export function readShortlist(value: string | null): string[] {
  try {
    const parsed = JSON.parse(value ?? "[]");
    if (Array.isArray(parsed) && parsed.length <= comparisonLimit &&
      parsed.every(id => typeof id === "string" && /^[a-z0-9_-]{1,80}$/i.test(id))) return [...new Set<string>(parsed)];
  } catch { /* An invalid selection starts empty. */ }
  return [];
}

// Only public IDs, scoped to this tab and account. Resolve against current
// inventory on every refresh, including when returning to an older search.
export function ShortlistProvider({children}: {children: ReactNode}) {
  const { createdAgents, currentProfileId, isSharedMode } = useAgentExchange();
  const offers = useMemo(() => publicOffers(createdAgents, isSharedMode), [createdAgents, isSharedMode]);
  const key = "ax-compare:" + (currentProfileId ?? "guest");
  const [selection, setSelection] = useState<{key: string; ids: string[]}>();
  useEffect(() => {
    let ids: string[] = [];
    try { ids = readShortlist(sessionStorage.getItem(key)); } catch { /* Use memory. */ }
    setSelection({key, ids});
  }, [key]);
  const agents = comparisonAgents(offers, selection?.key === key ? selection.ids : []);
  function change(ids: string[]) {
    const next = comparisonAgents(offers, ids).map(a => a.id);
    setSelection({key, ids: next});
    try {
      if (next.length) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch { /* Still works between routes. */ }
  }
  function toggle(id: string) {
    const ids = agents.map(agent => agent.id);
    change(ids.includes(id) ? ids.filter(key => key !== id) : [...ids, id]);
  }
  return <Shortlist.Provider value={{agents, change, toggle}}>{children}</Shortlist.Provider>;
}

export function CompareButton({agent}: {agent: CreatedAgent}) {
  const {agents, toggle} = useShortlist();
  const active = agents.some(a => a.id === agent.id);
  const full = !active && agents.length === comparisonLimit;
  return <button type="button" aria-pressed={active} disabled={full}
    aria-label={"Compare " + agent.name} title={full ? "Remove a service to compare another" : undefined}
    onClick={() => toggle(agent.id)}
    className="inline-flex min-h-10 items-center gap-1.5 text-[13px] font-medium text-ae-text-muted hover:text-ae-text aria-pressed:text-ae-primary disabled:cursor-default disabled:opacity-60">
    <svg aria-hidden viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {active ? <path d="m3 10 4 4L17 4"/> : <><rect x="2" y="3" width="6" height="14" rx="1.5"/><rect x="12" y="3" width="6" height="14" rx="1.5"/></>}
    </svg>
    {active ? "Selected" : "Compare"}
  </button>;
}
