import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import { BuyListingModal } from "../components/BuyListingModal";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { centsToDollarsInput, formatCents } from "../lib/money";
import { scheduleCalendar } from "../lib/reorderCalendar";
import { downloadTextFile } from "../lib/deliverableExport";
import { reorderOffer } from "../lib/reorder";
import {
  canApprove, dayLabel, localDay, nextReview, parseLimit, readSchedules, replaceSchedule,
  scheduleKey, sendScheduled, validDay, type Cadence, type Schedule,
} from "../lib/recurring";
import { useAgencyBilling } from "../lib/useAgencyBilling";
import { useAgencyPlan } from "../lib/useAgencyPlan";
import { hasAgency, readPlan } from "../lib/agency";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { LocalContract } from "../state/marketplaceTypes";

const link = "text-sm font-semibold text-ae-primary hover:underline";
const hint = "text-sm leading-6 text-ae-text-muted";
const label = "font-ae-label text-xs font-semibold uppercase tracking-[0.1em] text-ae-primary";
const box = "rounded-2xl border border-white/10 bg-ae-surface p-5 sm:p-6";
type Source = { contract: LocalContract; offer: NonNullable<ReturnType<typeof reorderOffer>> };

function ScheduleForm({ source, row, today, save, close }: {
  source: Source; row?: Schedule; today: string;
  save: (next: Schedule) => void; close: () => void;
}) {
  const { contract, offer } = source;
  const { buyerFeeCents, totalCents } = quoteContract(offer.price, PLATFORM_FEE_BPS);
  const [cadence, setCadence] = useState<Cadence>(row?.cadence ?? "monthly");
  const [date, setDate] = useState(row?.next ?? today);
  const [amount, setAmount] = useState(centsToDollarsInput(row?.limit ?? totalCents));
  const limit = parseLimit(amount);
  const anchor = row && row.next === date && cadence === row.cadence ? row.anchor : Number(date.slice(-2));
  const valid = validDay(date) && (date >= today || date === row?.next) && date < "9999-01-01";
  const next = valid ? nextReview({ cadence, next: date, anchor }, today) : "";
  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid && limit) save({ ...row, order: contract.id, cadence, anchor, next: date, limit, paused: row?.paused ?? false });
  }

  return (
    <form onSubmit={submit} className={box + " space-y-6 border-ae-primary/25"}>
      <div>
        <p className={label}>{row ? "Edit schedule" : "New schedule"} · {contract.organization}</p>
        <h2 className="mt-1 text-xl font-semibold">{contract.title}</h2>
        <p className={hint}>{offer.listing.name}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="min-w-0 space-y-2 text-sm font-medium">
          <span>Repeat</span>
          <select className="ax-input" value={cadence} onChange={event => setCadence(event.target.value as Cadence)}>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </label>
        <label className="min-w-0 space-y-2 text-sm font-medium">
          <span>{row ? "Next review" : "First review"}</span>
          <input className="ax-input min-w-0 [color-scheme:dark]" type="date" required
            min={row && row.next < today ? row.next : today} max="9998-12-31" value={date}
            onChange={event => setDate(event.target.value)}/>
        </label>
        <label className="min-w-0 space-y-2 text-sm font-medium">
          <span>Limit per order (USD)</span>
          <input className="ax-input tabular-nums" required inputMode="decimal" value={amount}
            onChange={event => setAmount(event.target.value)}/>
        </label>
      </div>
      <div className="space-y-2 rounded-xl bg-ae-background/70 p-4 text-sm leading-6" aria-live="polite">
        <div className="flex flex-wrap justify-between gap-1">
          <span className="text-ae-text-muted">{formatCents(offer.price)} + {formatCents(buyerFeeCents)} service fee</span>
          <strong>{formatCents(totalCents)} per order today</strong>
        </div>
        {!limit ? <p className="text-amber-300">Enter a positive limit with up to two decimal places.</p> :
          limit < totalCents && <p className="text-amber-300">The current total exceeds your limit. You can save this schedule, but approval will be blocked.</p>}
        {next ? <p className="border-t border-white/10 pt-2">Review {date <= today ? "today" : "on " + dayLabel(date)}, then {dayLabel(next)}.</p> :
          <p className="text-amber-300">Choose today or a future date.</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className={hint + " max-w-md"}>You’ll review the price and instructions before each order. Missed dates count as one review.</p>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={close}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={!valid || !limit}>Save schedule</PrimaryButton>
        </div>
      </div>
    </form>
  );
}

function RecurringOrders({ profile }: { profile: string }) {
  const { localContracts, createdAgents, createdOpportunities, hireRequests, contractDisputes,
    canDecideContract, ownsAgent } = useAgentExchange();
  const billing = useAgencyPlan();
  const live = useAgencyBilling();
  const [params, setParams] = useSearchParams();
  const requested = params.get("order");
  const key = scheduleKey(profile);
  const [today, setToday] = useState(localDay);
  const [rows, setRows] = useState<Schedule[]>([]);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<Schedule | null>(null);
  const [confirm, setConfirm] = useState("");
  const [review, setReview] = useState<Schedule | null>(null);

  function refresh() {
    try {
      const saved = readSchedules(localStorage, key);
      const current = (row: Schedule | null) => row && saved.some(item =>
        JSON.stringify(item) === JSON.stringify(row)) ? row : null;
      setEdit(current);
      setReview(current);
      setRows(saved);
      setReady(true);
    } catch {
      setReady(false);
      setNotice("Can’t read schedules in this browser. Check browser storage and reload.");
    }
    setToday(localDay());
  }

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => setToday(localDay()), 30000);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [key]);

  const sources: Source[] = [];
  for (const contract of localContracts) {
    if (!canDecideContract(contract) || !contract.agentId || ownsAgent(contract.agentId) ||
        (contract.currency && contract.currency !== "USD")) continue;
    const offer = reorderOffer({
      contract, buyerId: profile, agents: createdAgents, requests: hireRequests, briefs: createdOpportunities,
      hasDispute: contractDisputes.some(item => item.contractId === contract.id && item.status !== "Resolved"),
    });
    if (offer) sources.push({ contract, offer });
  }
  sources.sort((a, b) => b.contract.startDate.localeCompare(a.contract.startDate));
  const sourceFor = (id: string) => sources.find(s => s.contract.id === id);
  const available = sources.filter(s => !rows.some(row => row.order === s.contract.id));
  const adding = available.find(s => s.contract.id === requested);
  const atLimit = (live.restricted || (!!billing.profile && !billing.agency)) && rows.length >= 1;
  const byDate = [...rows].sort((a, b) => Number(a.paused) - Number(b.paused) || a.next.localeCompare(b.next));
  const selected = review && sourceFor(review.order);

  function close() {
    setConfirm("");
    setEdit(null);
    setReview(null);
    if (requested) setParams({}, { replace: true });
  }

  async function update(change: () => boolean | Promise<boolean>, message: string) {
    try {
      if (!navigator.locks) {
        setNotice("This browser can’t lock orders across tabs. Use a current browser on a secure connection.");
        return false;
      }
      const success = await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        if (!lock) throw new Error("Busy");
        return change();
      });
      setNotice(success ? message : "Check Hire requests before retrying this order.");
      return success;
    } catch {
      setNotice("Couldn’t save the change. Check other tabs and browser storage, then review the schedule.");
      return false;
    } finally {
      refresh();
      close();
    }
  }

  function change(before: Schedule | undefined, after: Schedule | null, message: string) {
    void update(() => {
      if (!before && readSchedules(localStorage, key).length > 0 && (live.restricted || (billing.profile && !hasAgency(readPlan(localStorage, profile))))) {
        throw new Error("Plan changed");
      }
      replaceSchedule(localStorage, key, before, after);
      return true;
    }, message);
  }

  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-ae-display text-3xl font-semibold tracking-tight sm:text-4xl">Recurring orders</h1>
          <p className={hint + " mt-2"}>Each order needs your approval. Schedules stay in this browser.</p>
        </div>
        {available.length > 0 && !adding && !edit && !atLimit && (
          <PrimaryButton onClick={() => { close(); setNotice(""); setParams({ order: available[0].contract.id }); }}>New schedule</PrimaryButton>
        )}
      </div>
      {notice && <p role="status" className="text-sm font-medium text-ae-primary">{notice}</p>}
      {ready && <>
        {requested && !sourceFor(requested) && <p role="alert">This purchase is unavailable for scheduling.</p>}
        {atLimit && available.length > 0 && !edit && <p className={hint}>
          Standard includes one schedule. Existing schedules stay available.{" "}
          <Link className={link} to="/contracts/agency">Add schedules with Agency →</Link>
        </p>}
        {adding && !atLimit && (
          <>
            {available.length > 1 && <label className="block max-w-full space-y-2 text-sm font-medium">
              <span>Completed purchase</span>
              <select className="ax-input" value={requested ?? ""} onChange={event => setParams({ order: event.target.value }, { replace: true })}>
                {available.map(({ contract }) => <option key={contract.id} value={contract.id}>
                  {contract.organization} · {contract.title} · {contract.startDate}
                </option>)}
              </select>
            </label>}
            <ScheduleForm key={adding.contract.id} source={adding} today={today} close={close}
              save={row => change(undefined, row, "Schedule saved.")}/>
          </>
        )}
        {!rows.length && !adding && <div className={box + " space-y-2"}>
          <h2 className="text-xl font-semibold">No recurring orders yet</h2>
          <p className={hint}>Start with a completed fixed-price purchase. Choose weekly or monthly reviews and set a limit that includes the service fee.</p>
          {!available.length && <Link className={link} to="/buy">Browse fixed-price work →</Link>}
        </div>}
        {(!adding || atLimit) && byDate.map(row => {
          const source = sourceFor(row.order);
          if (edit && sourceFor(edit.order) && edit.order !== row.order) return null;
          if (source && edit?.order === row.order && !row.sending) return (
            <ScheduleForm key={row.order} source={source} row={edit} today={today} close={close}
              save={next => change(edit, next, "Schedule updated.")}/>
          );
          const total = source && quoteContract(source.offer.price, PLATFORM_FEE_BPS).totalCents;
          const due = row.next <= today;
          const over = total !== undefined && total > row.limit;
          const status = row.sending ? "Check request" : row.paused ? "Paused" : !source ? "Unavailable" :
            over ? "Over limit" : due ? "Ready for review" : "Scheduled";
          const advance = () => change(row, { ...row, sending: false, next: nextReview(row, localDay()) }, "Review skipped.");
          return (
            <article key={row.order} className={box + " space-y-4" + (requested === row.order ? " border-ae-primary/50" : "")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-60">
                  <p className={over || row.sending ? label.replace("text-ae-primary", "text-amber-300") : label}>{status} · {row.cadence}</p>
                  <h2 className="mt-2 text-xl font-semibold">{source?.contract.title ?? "Original purchase unavailable"}</h2>
                  {source && <p className={hint}>{source.contract.organization} · {source.offer.listing.name}</p>}
                </div>
                {source && total && canApprove(row, today, total) &&
                  <PrimaryButton onClick={() => { setNotice(""); setReview(row); }}>Review order</PrimaryButton>}
              </div>
              <dl className="grid grid-cols-2 gap-4 rounded-xl bg-ae-background/70 p-4 text-sm tabular-nums sm:grid-cols-3">
                <div className="col-span-2 sm:col-span-1"><dt className={hint}>Review date</dt><dd className="font-semibold">{dayLabel(row.next)}</dd></div>
                <div><dt className={hint}>With fees</dt><dd className="font-semibold">{total ? formatCents(total) : "Unavailable"}</dd></div>
                <div><dt className={hint}>Order limit</dt><dd className="font-semibold">{formatCents(row.limit)}</dd></div>
              </dl>
              {over && <p className="text-sm text-amber-300">Approval is blocked until the total falls within your limit.</p>}
              {row.last && <p className={hint}>Last request · {dayLabel(row.last.date)} · {formatCents(row.last.total)} including fees · <Link className={link} to="/applications">Hire requests ↗</Link></p>}
              {row.sending ? (
                <div className="space-y-3">
                  <p className={hint}>This order may already be sending. Check <Link className={link} to="/applications">Hire requests</Link> before reopening it.</p>
                  <div className="flex flex-wrap gap-4">
                    <button className={link} onClick={advance}>Move to next review</button>
                    <button className={link} onClick={() => change(row, { ...row, sending: false }, "Review reopened.")}>I checked. No request was sent.</button>
                  </div>
                </div>
              ) : confirm === row.order ? (
                <div className="flex flex-wrap items-center gap-4">
                  <p className={hint}>Stop future reviews? Existing requests will stay open.</p>
                  <button className={link} onClick={() => setConfirm("")}>Keep schedule</button>
                  <button className="text-sm font-semibold text-amber-300" onClick={() => change(row, null, "Schedule cancelled.")}>Confirm cancellation</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  {source && <button className={link} onClick={() => { close(); setEdit(row); setNotice(""); }}>Edit</button>}
                  <button className={link} onClick={() => change(row, { ...row, paused: !row.paused }, row.paused ? "Schedule resumed." : "Schedule paused.")}>{row.paused ? "Resume" : "Pause"}</button>
                  {!row.paused && <button className={link} onClick={advance}>Skip review</button>}
                  {!row.paused && source && <button className={link} onClick={() => {
                    downloadTextFile("agentexchange-" + row.cadence + "-review.ics", scheduleCalendar(row, window.location.origin), "text/calendar");
                    setNotice("Calendar file downloaded. If you change the schedule, update your calendar separately.");
                  }}>Calendar (.ics)</button>}
                  {source && <Link className={link} to={"/contracts/" + encodeURIComponent(row.order)}>Original order ↗</Link>}
                  <button className="text-ae-text-muted hover:underline sm:ml-auto" onClick={() => setConfirm(row.order)}>Cancel schedule</button>
                </div>
              )}
            </article>
          );
        })}
        {review && selected && <BuyListingModal isOpen listing={selected.offer.listing}
          repeatDraft={{ organization: selected.offer.organization, note: selected.offer.note }}
          scheduled={{
            organizationId: selected.contract.organizationId, limit: review.limit,
            approve: (total, send) => update(() => sendScheduled(localStorage, key, review, localDay(), total, send),
              "Order sent. Your next review is scheduled."),
          }}
          onClose={() => setReview(null)}/>}
      </>}
    </div>
  );
}

export function RecurringOrdersPage() {
  const { currentProfileId, loading, error } = useAgentExchange();
  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <Link className={link} to="/contracts">← Contracts</Link>
      {loading ? <p role="status">Loading orders…</p> : error ? <p role="alert">Refresh to check your latest purchases.</p>
        : currentProfileId ? <RecurringOrders key={currentProfileId} profile={currentProfileId}/>
          : <p>Sign in to schedule a completed purchase.</p>}
    </section>
  );
}
