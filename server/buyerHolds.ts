// A buyer's card hold that started and never got a clean answer: Stripe timed
// out, the database was away, or the function was stopped. Until it is settled
// the money may be held at Stripe while the contract says it isn't.
//
// One-step Buy retries its own (server/purchases.ts) until the order is
// cancelled. This file settles the ones a connected assistant started with
// pay_for_order, every 5 minutes, ends either kind once its order is cancelled,
// and lets cancel_order settle either kind first. Finishing replays the same Stripe key,
// so it can never make a second hold. Ending looks for the hold at Stripe and
// cancels it before the contract may be paid another way.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buyerHoldRef, CardHoldRefused, FundingError, fundingAttemptKey, placeBuyerHold, type BuyerHoldResume, type FundingDeps } from "./funding.js";
import type { Ledger } from "./ledger.js";
import { MoneyOperationError, runMoneyOperation } from "./moneyOperations.js";
import { MAX_HOLD_ATTEMPTS } from "./purchases.js";

const HOUR_MS = 3_600_000;
/** begin_money_operation stops replaying here, an hour before Stripe may forget the key. */
const REPLAY_MS = 23 * HOUR_MS;
/** A failed try is retried after 5 minutes. Stripe may still be working on it for the first two. */
const RETRY_MS = 5 * 60_000;
const QUIET_MS = 2 * 60_000;
/** The payment job has other work and a minute in all. What is left waits for the next run. */
const SWEEP_MS = 15_000;

export interface BuyerHoldRow {
  key: string;
  profile_id: string;
  contract_id: string;
  request: Record<string, unknown> & { resume?: BuyerHoldResume };
  amount_cents: number;
  attempts: number;
  created_at: string;
  lease_until: string | null;
  next_attempt_at: string;
}
const COLUMNS = "key,profile_id,contract_id,request,amount_cents,attempts,created_at,lease_until,next_attempt_at";
const leased = (row: BuyerHoldRow, now: number) => row.lease_until !== null && Date.parse(row.lease_until) > now;

/** The contracts, of the ones asked about, whose current payment attempt is a buyer's hold that hasn't settled. */
export async function unsettledBuyerHolds(client: SupabaseClient, ledger: Ledger, contractIds: string[]): Promise<Map<string, BuyerHoldRow>> {
  const found = new Map<string, BuyerHoldRow>();
  if (!contractIds.length) return found;
  const { data, error } = await client.from("money_operations").select(COLUMNS).eq("kind", "fund_buyer").is("completed_at", null).in("contract_id", contractIds);
  if (error) throw new Error("Could not read unsettled holds");
  // A refused card also leaves its row open, but the attempt it belonged to is over.
  for (const row of (data ?? []) as BuyerHoldRow[]) if (row.key === (await fundingAttemptKey(ledger, row.contract_id))) found.set(row.contract_id, row);
  return found;
}

async function close(client: SupabaseClient, row: BuyerHoldRow, result: Record<string, unknown>) {
  const { error } = await client.from("money_operations").update({ completed_at: new Date().toISOString(), result, lease_until: null, lease_token: null }).eq("key", row.key).is("completed_at", null);
  if (error) throw new Error("Could not close a settled hold");
}

/**
 * End this attempt with nothing held. It throws while the outcome isn't known,
 * so nobody is told a card is free when it may not be.
 */
export async function endBuyerHold(client: SupabaseClient, deps: FundingDeps, row: BuyerHoldRow, reason: string, now = Date.now()): Promise<void> {
  const failedAt = Date.parse(row.next_attempt_at) - RETRY_MS;
  if (leased(row, now) || (row.attempts > 0 && now - failedAt < QUIET_MS)) throw new MoneyOperationError(409, "Payment operation is in progress; retry later");
  const release = async () => {
    const contract = await deps.ledger.getContract(row.contract_id);
    if (!contract) throw new Error("Missing contract");
    const customerId = (await deps.ledger.getBillingAccount(row.profile_id))?.stripe_customer_id;
    const open = customerId ? await deps.stripe.openBuyerHolds({ customerId, contractId: row.contract_id, since: Math.floor(Date.parse(row.created_at) / 1000) - 60 }) : [];
    const record = (providerRef: string, status: "authorized" | "failed") =>
      deps.ledger.recordPayment({ contractId: row.contract_id, providerRef, kind: "charge", amountCents: row.amount_cents, currency: contract.currency, status, metadata: { offSession: true, refused: reason }, authorizedBy: "human" });
    // An ending that was cut short may have cancelled a hold and left it recorded as held.
    const recorded = await deps.ledger.authorizedPaymentRef(row.contract_id);
    if (recorded && !open.includes(recorded) && (await deps.stripe.retrievePaymentIntent(recorded)).status !== "canceled") throw new Error("A recorded payment isn't open or cancelled");
    // On record before it is cancelled, so Stripe's own notice about it always finds its payment.
    for (const id of open) await record(id, "authorized");
    for (const id of open) await deps.stripe.cancelPaymentIntent(id);
    // A failed payment row is what lets the contract be paid again, so it comes after the hold is gone.
    const ended = new Set(recorded ? [...open, recorded] : open);
    for (const id of ended) await deps.ledger.updatePayment(id, { status: "failed" });
    if (!ended.size) await record(buyerHoldRef(row.key), "failed");
    if (contract.payment_status === "authorized") await deps.ledger.setPaymentStatus(row.contract_id, "unfunded");
    return { ended: reason };
  };
  if (row.attempts > 0 && now - Date.parse(row.created_at) >= REPLAY_MS) {
    // Too old for anyone to start again, so there is no lease to take.
    await close(client, row, await release());
    return;
  }
  await runMoneyOperation(deps.operations, { key: row.key, kind: "fund_buyer", profileId: row.profile_id, contractId: row.contract_id, request: row.request, amountCents: row.amount_cents }, release);
}

export interface BuyerHoldReport { checked: number; held: number; refused: number; ended: number; retry: number; failed: number }

/** What is due: payments an assistant started, then one-step Buy's on orders that were cancelled, which nothing else would release. */
async function dueHolds(client: SupabaseClient, now: number): Promise<BuyerHoldRow[]> {
  const unsettled = () => client.from("money_operations").select(COLUMNS).eq("kind", "fund_buyer").is("completed_at", null).lte("next_attempt_at", new Date(now).toISOString());
  const [assistant, purchase] = await Promise.all([
    unsettled().not("request->resume", "is", null).order("next_attempt_at").limit(5),
    // A refused card leaves its row open for good, so the newest come first.
    unsettled().is("request->resume", null).order("created_at", { ascending: false }).limit(50),
  ]);
  if (assistant.error || purchase.error) throw new Error("Could not read unsettled holds");
  const rows = (purchase.data ?? []) as BuyerHoldRow[];
  if (!rows.length) return (assistant.data ?? []) as BuyerHoldRow[];
  const { data, error } = await client.from("contracts").select("id").eq("status", "Cancelled").in("id", rows.map((row) => row.contract_id));
  if (error) throw new Error("Could not read cancelled orders");
  const cancelled = new Set(((data ?? []) as Array<{ id: string }>).map((contract) => contract.id));
  return [...((assistant.data ?? []) as BuyerHoldRow[]), ...rows.filter((row) => cancelled.has(row.contract_id)).slice(0, 5)];
}

/** The 5-minute backstop, for api/reconcile-payments.ts. */
export async function sweepBuyerHolds(client: SupabaseClient, deps: FundingDeps, now = Date.now()): Promise<BuyerHoldReport> {
  const report: BuyerHoldReport = { checked: 0, held: 0, refused: 0, ended: 0, retry: 0, failed: 0 };
  const deadline = Date.now() + SWEEP_MS;
  // Moved back in the line, so one that keeps failing can't hold up the others.
  const later = (row: BuyerHoldRow) => client.from("money_operations").update({ next_attempt_at: new Date(now + RETRY_MS).toISOString() }).eq("key", row.key).is("completed_at", null);
  for (const row of await dueHolds(client, now)) {
    if (Date.now() >= deadline) break;
    const { resume } = row.request;
    if (leased(row, now)) continue;
    report.checked += 1;
    try {
      const contract = await deps.ledger.getContract(row.contract_id);
      const current = row.key === (await fundingAttemptKey(deps.ledger, row.contract_id));
      const mayBeHeld = contract?.payment_status === "unfunded" || (contract?.payment_status === "authorized" && contract.status === "Cancelled");
      // A cancelled order may have nothing held, so Stripe is asked even when a later attempt followed this one.
      if (!contract || !mayBeHeld || (!current && contract.status !== "Cancelled")) {
        // It was refused, or it did finish and only the last line was lost.
        await close(client, row, { ended: "settled" });
        continue;
      }
      // Finish only what the buyer still allows: the order stands and the connection may pay.
      let wanted = false;
      if (resume && contract.status !== "Cancelled") {
        const { data: link, error: linkError } = await client.from("assistant_links").select("access").eq("id", resume.linkId).maybeSingle();
        if (linkError) throw new Error("Could not read the connection");
        wanted = (link as { access: string } | null)?.access === "pay";
      }
      if (resume && wanted && row.attempts < MAX_HOLD_ATTEMPTS && now - Date.parse(row.created_at) < REPLAY_MS) {
        try {
          await placeBuyerHold(deps, { contractId: row.contract_id, buyerProfileId: row.profile_id, ...resume, onlyKey: row.key });
          report.held += 1;
          continue;
        } catch (e) {
          if (e instanceof CardHoldRefused) {
            report.refused += 1;
            continue;
          }
          // The order's price or its business changed since, so this payment can't be finished as it was agreed.
          const changed = e instanceof MoneyOperationError ? /operation conflict/.test(e.message) : e instanceof FundingError && (await deps.ledger.getContract(row.contract_id))?.payment_status === "unfunded";
          if (!changed) {
            report.retry += 1;
            await later(row);
            continue;
          }
        }
      }
      await endBuyerHold(client, deps, row, wanted ? "gave_up" : "no_longer_wanted", now);
      report.ended += 1;
    } catch {
      report.failed += 1;
      await later(row);
    }
  }
  return report;
}
