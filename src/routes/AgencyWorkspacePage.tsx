import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AuthRequiredNotice } from "../components/AuthRequiredNotice";
import { AgencyBilling } from "../components/AgencyBilling";
import { GlassCard } from "../components/GlassCard";
import { savedAccess } from "../components/ClientPortal";
import { clientWorkspaces, type ClientWorkspace } from "../lib/clientReports";
import { dayLabel, localDay, readSchedules, scheduleKey, type Schedule } from "../lib/recurring";
import { usePortal } from "../lib/usePortal";
import { useAgentExchange } from "../state/AgentExchangeContext";
const hint = "text-sm leading-6 text-ae-text-muted";
const link = "text-sm font-semibold text-ae-primary hover:underline";

function ClientRow({ client, profile, schedules }: {
  client: ClientWorkspace; profile: string; schedules: Schedule[] | null;
}) {
  const key = JSON.stringify(["ax-portal", "ax-report-brand:" + profile, client.id]);
  const guest = savedAccess(key)?.guest;
  const { portal, unavailable, offline } = usePortal(guest);
  const status = !guest ? "No link" : unavailable ? "Link inactive" : offline ? "Offline" : !portal ? "Checking…" :
    !portal.reply ? "Awaiting review" : portal.reply.decision === "changes" ? "Changes requested" : "Approved";
  const orders = new Set(client.orders.map(order => order.id));
  const rows = schedules?.filter(row => orders.has(row.order)).sort((a,b) => a.next.localeCompare(b.next));
  const next = rows?.find(row => !row.paused);
  const report = client.items[0]?.contractId ?? client.orders[0].id;
  return (
    <li className="grid items-center gap-3 py-4 sm:grid-cols-[1.1fr_1fr_1fr]">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h3 className="font-semibold">{client.name}</h3>
        <p className={hint}>{client.items.length} approved {client.items.length === 1 ? "delivery" : "deliveries"}</p>
      </div>
      <div className="flex justify-between gap-2 sm:block">
        <p className={status === "Changes requested" ? "text-sm text-amber-300" : hint}>{status}</p>
        <Link className={link} to={"/contracts/reports?order=" + encodeURIComponent(report)}>Client report →</Link>
      </div>
      <div className="flex justify-between gap-2 sm:block">
        <p className={hint}>{!rows ? "Storage unavailable" : !next ? rows.length ? "Paused" : "No schedule" :
          next.sending ? "Check request" : next.next <= localDay() ? "Review due" : dayLabel(next.next)}</p>
        <Link className={link} to={next ? "/contracts/recurring?order=" + encodeURIComponent(next.order) : "/contracts/recurring"}>Recurring orders →</Link>
      </div>
    </li>
  );
}

export function Overview({ profile }: { profile: string }) {
  const { localContracts, contractWorkspaces, contractDisputes, canDecideContract } = useAgentExchange();
  const clients = clientWorkspaces(localContracts, contractWorkspaces, contractDisputes, canDecideContract);
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  useEffect(() => {
    function refresh() {
      try { setSchedules(readSchedules(localStorage, scheduleKey(profile))); }
      catch { setSchedules(null); }
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [profile]);
  return (
    <GlassCard className="sm:px-7">
      <h2 className="mb-1 text-xl font-semibold">Clients <span className="ml-1 text-ae-text-muted">{clients.length}</span></h2>
      {clients.length ? <ul className="divide-y divide-white/10">
        {clients.map(client => <ClientRow key={client.id} client={client} schedules={schedules} profile={profile}/>)}
      </ul> : <p className={hint}>Client organizations appear here after their first purchase. <Link className={link} to="/buy">Buy work →</Link></p>}
    </GlassCard>
  );
}

export function AgencyWorkspacePage() {
  const { currentProfileId, loading, error, isSharedMode } = useAgentExchange();
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/contracts" className={link}>← Contracts</Link>
      <h1 className="font-ae-display text-3xl font-semibold tracking-tight sm:text-4xl">Agency workspace</h1>
      <p className={hint}>Manage client reports and review upcoming orders. This browser remembers your schedules and the review links you create here.</p>
      <div className="flex flex-wrap gap-5">
        <Link className={link} to="/contracts/reports">Client reports →</Link>
        <Link className={link} to="/contracts/recurring">Recurring orders →</Link>
      </div>
      {isSharedMode && currentProfileId && <AgencyBilling key={currentProfileId}/>}
      {loading ? <p role="status">Loading clients…</p> : isSharedMode && !currentProfileId && !error ?
        <AuthRequiredNotice action="compare Agency plans and manage billing"/> : error || !currentProfileId ?
        <p role="alert">Couldn’t load your clients. Reload to try again.</p> : <Overview key={currentProfileId} profile={currentProfileId}/>}
    </div>
  );
}
