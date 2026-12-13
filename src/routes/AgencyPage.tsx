import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { GlassCard } from "../components/GlassCard";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { savedAccess } from "../components/ClientPortal";
import { agencyPrices, renewalDay, type AgencyAction, type Interval, type Plan } from "../lib/agency";
import { clientWorkspaces, type ClientWorkspace } from "../lib/clientReports";
import { formatCents } from "../lib/money";
import { dayLabel, localDay, readSchedules, scheduleKey, type Schedule } from "../lib/recurring";
import { useAgencyPlan } from "../lib/useAgencyPlan";
import { usePortal } from "../lib/usePortal";
import { useAgentExchange } from "../state/AgentExchangeContext";

const hint = "text-sm leading-6 text-ae-text-muted";
const link = "text-sm font-semibold text-ae-primary hover:underline";
const label = "font-ae-label text-xs font-semibold uppercase tracking-[.12em] text-ae-primary";
const savings = agencyPrices.monthly * 12 - agencyPrices.yearly;
const rate = (interval: Interval) => formatCents(agencyPrices[interval]) + (interval === "yearly" ? " per year" : " per month");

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

function Overview({ profile }: { profile: string }) {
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

type Choice = { action: AgencyAction; title: string; detail: string; confirm: string; expected: Plan };

function Confirmation({ choice, cancel, apply, busy }: {
  choice: Choice; cancel: () => void; apply: () => void; busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="plan-choice" className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl border border-white/15 bg-ae-surface p-6 text-ae-text backdrop:bg-black/75"
      onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <p className={label}>Local billing preview</p>
      <h2 id="plan-choice" className="mt-3 text-2xl font-semibold">{choice.title}</h2>
      <p className="mt-3 leading-7">{choice.detail}</p>
      <p className={hint + " mt-3"}>This simulation never charges a card. Work orders and their service fees are separate.</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <SecondaryButton disabled={busy} onClick={cancel}>Go back</SecondaryButton>
        <PrimaryButton disabled={busy} onClick={apply}>{choice.confirm}</PrimaryButton>
      </div>
    </dialog>
  );
}

export function AgencyPage() {
  const { plan, profile, agency, busy, error, act } = useAgencyPlan();
  const { loading } = useAgentExchange();
  const [interval, setIntervalChoice] = useState<Interval>("monthly");
  const [choice, setChoice] = useState<Choice | null>(null);
  const [notice, setNotice] = useState("");
  if (!plan || !profile) return <p role="status">{error || (loading || profile ? "Loading your plan…" : "Agency billing is available in the local buyer demo.")}</p>;
  const now = plan.clock > localDay() ? plan.clock : localDay();
  const due = plan.due && dayLabel(plan.due);
  const ending = plan.status === "ending";
  const failed = plan.status === "failed";
  const alternative = plan.nextInterval === "yearly" ? "monthly" : "yearly";
  const pendingChange = plan.interval !== plan.nextInterval;

  function ask(action: AgencyAction, title: string, detail: string, confirm: string) {
    if (!plan) return;
    setNotice("");
    setChoice({ action, title, detail, confirm, expected: plan });
  }

  async function commit() {
    if (!choice) return;
    const success = await act(choice.expected, choice.action);
    setChoice(null);
    if (success) {
      setNotice("Local plan updated. No payment was taken.");
      window.scrollTo(0, 0);
    }
  }

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center justify-between gap-4">
        <Link className={link} to="/contracts">← Contracts</Link>
        <Link className={link} to="/account">Account & payments</Link>
      </div>
      <header>
        <h1 className="font-ae-display text-3xl font-semibold tracking-tight sm:text-4xl">{agency ? "Agency workspace" : "Agency plan"}</h1>
        <p className={hint + " mt-2"}>Local billing preview · Test prices in USD · No real charges</p>
      </header>
      {error && <p role="alert" className="text-amber-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-ae-primary">{notice}</p>}
      {plan.status === "standard" ? (
        <div className="grid gap-4 md:grid-cols-[.85fr_1.15fr]">
          <GlassCard className="order-last space-y-5 sm:p-7 md:order-first">
            <div className="flex min-h-10 items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Standard</h2><span className="text-xs text-ae-text-muted">Current plan</span>
            </div>
            <p className="font-ae-display text-4xl font-semibold">$0 <span className={hint}>/ month</span></p>
            <p className={hint}>Buy work as you need it. Order prices and service fees still apply.</p>
            <ul className="space-y-3 border-t border-white/10 pt-5 text-sm">
              <li>Fixed-price purchases and reorders</li>
              <li>One recurring schedule</li>
              <li>Branded report downloads</li>
            </ul>
            <Link className={link + " block"} to="/contracts/reports">Open reports →</Link>
          </GlassCard>
          <GlassCard className="space-y-5 border-ae-primary/30 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Agency</h2>
              <div role="group" aria-label="Billing interval" className="flex rounded-xl bg-ae-background p-1">
                {(["monthly", "yearly"] as const).map(i =>
                  <button className="rounded-lg px-3 py-2 text-sm font-semibold capitalize text-ae-text-muted aria-pressed:bg-ae-surface-highest aria-pressed:text-ae-primary"
                    key={i} aria-pressed={interval === i} onClick={() => setIntervalChoice(i)}>{i}</button>)}
              </div>
            </div>
            <div aria-live="polite">
              <p className="font-ae-display text-4xl font-semibold">{formatCents(agencyPrices[interval])} <span className={hint}>/ {interval === "yearly" ? "year" : "month"}</span></p>
              <p className="mt-2 text-sm text-ae-primary">{interval === "yearly" ?
                "Save " + formatCents(savings) + " compared with 12 monthly payments." :
                "Save " + formatCents(savings) + " a year with yearly billing."}</p>
            </div>
            <ul className="space-y-3 border-t border-white/10 pt-5 text-sm">
              {["See client approvals and upcoming reviews together", "Create private links for branded reports", "Schedule repeat orders for multiple clients"].map(feature =>
                <li className="flex gap-3" key={feature}><span aria-hidden className="text-ae-primary">✓</span>{feature}</li>)}
            </ul>
            <PrimaryButton className="w-full" onClick={() => ask(interval, "Start Agency at " + rate(interval) + "?",
              "The first simulated payment is " + formatCents(agencyPrices[interval]) + " today. The plan renews " + interval + " from " +
              dayLabel(renewalDay(now, interval)) + " until you cancel.", "Confirm test upgrade")}>Review upgrade</PrimaryButton>
          </GlassCard>
        </div>
      ) : (
        <GlassCard className="space-y-4 border-ae-primary/20 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className={label}>{failed ? "Renewal failed" : ending ? "Ends " + due : "Agency · Active"}</p>
              <h2 className="mt-2 text-2xl font-semibold">{rate(failed ? plan.nextInterval : plan.interval)}</h2>
            </div>
            {agency && !ending && <div className="sm:text-right">
              <p className={hint}>Next simulated payment</p>
              <p className="font-semibold">{formatCents(agencyPrices[plan.nextInterval])} · {due}</p>
            </div>}
          </div>
          {failed || ending ? <p className={hint}>
            {failed ? "Agency features are paused. Retry the simulated payment or return to Standard." : "Agency stays active until " + due + ". There’s no further renewal."}
            {" "}You can still manage existing schedules and links.
          </p> : pendingChange && <p className={hint}>You’ll switch to {plan.nextInterval} billing on {due}.</p>}
          <div className="flex flex-wrap items-center gap-3">
            {failed ? <>
              <PrimaryButton onClick={() => ask("retry", "Retry this renewal?", "A new period starts at " + rate(plan.nextInterval) + " today.", "Retry test payment")}>Retry payment</PrimaryButton>
              <SecondaryButton onClick={() => ask("end", "Return to Standard?", "Keep existing reports and schedules without retrying the payment.", "Return to Standard")}>End plan</SecondaryButton>
            </> : ending ?
              <PrimaryButton onClick={() => ask("resume", "Keep Agency?", "Renew at " + rate(plan.interval) + " on " + due + ".", "Confirm renewal")}>Resume renewal</PrimaryButton> :
              <>
                <SecondaryButton onClick={() => ask(alternative, pendingChange ? "Keep your current billing interval?" : "Switch to " + alternative + " billing?",
                  "Your next payment will be " + rate(alternative) + " starting " + due + ". Nothing is due today.", "Confirm change")}>
                  {pendingChange ? "Undo billing change" : "Switch to " + alternative}
                </SecondaryButton>
                <button className="px-2 py-2 text-sm text-ae-text-muted hover:underline" onClick={() => ask("cancel", "Cancel renewal?",
                  "Agency stays active through this period. On " + due + " you’ll return to Standard. Existing links and schedules stay available. Any pending plan change will be removed.", "Cancel renewal")}>Cancel renewal</button>
              </>}
          </div>
        </GlassCard>
      )}
      {agency && <Overview profile={profile}/>}
      {!!plan.history.length && <details className="rounded-2xl border border-white/10 px-5 py-4">
        <summary className="cursor-pointer font-semibold">Billing history</summary>
        <ul className="mt-3 divide-y divide-white/10 text-sm">
          {plan.history.map((row,index) => <li key={index} className="flex flex-wrap gap-x-4 gap-y-1 py-3">
            <span className="text-ae-text-muted">{dayLabel(row.day)}</span><span>{row.label}</span>
            {row.cents !== undefined && <span className="ml-auto tabular-nums">{formatCents(row.cents)} simulated</span>}
          </li>)}
        </ul>
      </details>}
      {!!plan.history.length && <details className="rounded-2xl border border-white/10 px-5 py-4">
        <summary className="cursor-pointer text-sm font-semibold text-ae-text-muted">Test billing · {dayLabel(now)}</summary>
        <p className={hint + " mt-3"}>The test clock affects only this local subscription. Order dates and review links keep their original dates.</p>
        {agency && <div className="mt-3 flex flex-wrap gap-3">
          <SecondaryButton onClick={() => ask("advance", "Advance to " + due + "?", ending ? "This ends the plan." :
            "Simulate a successful renewal for " + formatCents(agencyPrices[plan.nextInterval]) + ".", "Advance clock")}>
            {ending ? "Test plan expiry" : "Test successful renewal"}
          </SecondaryButton>
          {!ending && <SecondaryButton onClick={() => ask("fail", "Test a failed payment?", "Advance to " + due + " and pause Agency features until you retry.", "Simulate failure")}>Test failed renewal</SecondaryButton>}
        </div>}
        <button className={link + " mt-4"} onClick={() => ask("reset", "Reset the billing demo?",
          "Clear this profile’s simulated billing history, return to Standard and reset the test clock. Existing client links and orders will stay in place.",
          "Reset billing demo")}>Reset billing demo</button>
      </details>}
      {choice && <Confirmation choice={choice} cancel={() => setChoice(null)} apply={() => void commit()} busy={busy}/>}
    </section>
  );
}
