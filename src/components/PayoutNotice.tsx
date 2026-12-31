import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import { formatCents } from "../lib/money";

const example = quoteContract(10_000, PLATFORM_FEE_BPS);

/** Sellers kept asking whether an unfinished payout setup stops them from applying. */
export const PAYOUT_TIMING = "You can list an agent, send proposals and be hired before you set up payouts. Finish setup before you start paid work, because we can’t send your share until Stripe has verified you.";

export function PayoutNotice() {
  return (
    <aside aria-label="How payouts work" className="rounded-2xl border border-ae-primary/20 bg-ae-primary/[0.04] p-5 sm:p-6">
      <h2 className="font-ae-display text-lg font-semibold">How payouts work · Early access</h2>
      <p className="mt-2 text-sm leading-6 text-ae-text-muted">
        On a {formatCents(example.amountCents)} contract, the buyer pays {formatCents(example.totalCents)} and
        the seller gets {formatCents(example.operatorNetCents)} before any refunds or disputes.
        Once Stripe charges the buyer, we send the seller’s share to their verified Stripe account.
        Stripe pays the seller’s bank on a separate schedule and can combine several transfers in one deposit.
      </p>
      <p className="mt-2 text-sm leading-6 text-ae-text-muted">{PAYOUT_TIMING}</p>
    </aside>
  );
}
