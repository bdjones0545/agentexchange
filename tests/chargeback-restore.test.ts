import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTransferable, fundsInDispute, transferPayout, type PayoutRow, type SellerGateway } from "../server/connect";
import { disputeStateFromStatuses, type PaymentSnapshot, type StripeGateway } from "../server/stripe";
import { memoryOperations } from "./money-operation-store";

const paid: PaymentSnapshot = { id: "pi_1", status: "succeeded", amount: 10300, amountReceived: 10300, currency: "USD", contractId: "c1", chargeId: "ch_1", captureBefore: null, refunded: 0, disputed: false, dispute: "none" };

/** A tiny Stripe + database: transfers with their reversals, and the payout row as reconciliation saves it. */
function world(pending = false) {
  const transfers = new Map<string, { amount: number; reversed: number }>([["tr_1", { amount: 8500, reversed: 0 }]]);
  let payment: PaymentSnapshot = { ...paid };
  let row: PayoutRow = { id: "p1", contract_id: "c1", operator_profile_id: "seller", payment_intent_id: "pi_1", net_cents: 8500, currency: "USD", provider_ref: "tr_1", status: "transferred", reversed_cents: 0, restore_ref: null, restored_cents: 0 };
  if (pending) {
    transfers.clear();
    row = { ...row, provider_ref: null, status: "pending" };
  }
  let priorAttempt = false;
  let ready = true;
  let destination = "acct_seller";
  const restores: number[] = [];
  const sent: number[] = [];
  const gateway = {
    readiness: async () => ({ transfers: ready, payouts: ready }),
    transfer: async ({ amount }: { amount: number }) => {
      sent.push(amount);
      transfers.set("tr_1", { amount, reversed: 0 });
      return "tr_1";
    },
    restoreTransfer: async ({ amount }: { amount: number }) => { restores.push(amount); transfers.set("tr_restore", { amount, reversed: 0 }); return "tr_restore"; },
    retrieveTransfer: async (id: string) => ({ ...transfers.get(id)!, destination }),
    reverseTransfer: async (id: string, amount: number) => { transfers.get(id)!.reversed += amount; },
  } as unknown as SellerGateway;
  const client = {
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === "seller_accounts" ? { stripe_account_id: "acct_seller" } : priorAttempt ? { key: "transfer:p1" } : null, error: null }) }) }),
      update: (patch: Partial<PayoutRow>) => ({ eq: async () => { row = { ...row, ...patch }; return { error: null }; } }),
    }),
  } as unknown as SupabaseClient;
  const stripe = { retrievePaymentIntent: async () => ({ ...payment }) } as unknown as StripeGateway;
  const ops = memoryOperations();
  return {
    run: () => transferPayout(client, ops, gateway, stripe, row),
    set: (patch: Partial<PaymentSnapshot>) => { payment = { ...payment, ...patch }; },
    held: () => { // what the seller holds across both transfers
      let total = 0; for (const t of transfers.values()) total += t.amount - t.reversed; return total;
    },
    row: () => row,
    changedAccount: () => { destination = "acct_original"; },
    prior: () => { priorAttempt = true; },
    verified: (value: boolean) => { ready = value; },
    manualReversal: () => { transfers.get("tr_1")!.reversed = 500; },
    sent, restores,
  };
}

describe("adjustments before seller transfer", () => {
  it("withholds only the proportional share across setup, retries, later refunds and a won dispute", async () => {
    const w = world(true);
    w.set({ refunded: 2575 });
    w.verified(false);
    expect(await w.run()).toEqual({ state: "awaiting_verification" });
    expect(w.row()).toMatchObject({ status: "pending", reversed_cents: 2125 });
    w.verified(true);
    await w.run();
    await w.run();
    expect(w.sent).toEqual([6375]);
    expect(w.held()).toBe(6375);
    w.set({ refunded: 5150 });
    await w.run();
    await w.run();
    expect(w.held()).toBe(4250);
    w.set({ disputed: true, dispute: "open" });
    await w.run();
    expect(w.held()).toBe(0);
    w.set({ dispute: "won" });
    w.verified(false);
    await w.run();
    expect(w.held()).toBe(0);
    w.verified(true);
    await w.run();
    await w.run();
    expect(w.restores).toEqual([4250]);
    expect(w.held()).toBe(4250);
    w.set({ refunded: 10300 });
    await w.run();
    expect(w.held()).toBe(0);
    expect(w.row().reversed_cents).toBe(8500);
  });

  it("withholds a fully refunded charge without starting a transfer", async () => {
    const w = world(true);
    w.set({ refunded: 10300 });
    await w.run();
    expect(await w.run()).toEqual({ state: "withheld" });
    expect(w.sent).toEqual([]);
    expect(w.row()).toMatchObject({ reversed_cents: 8500, status: "reversed", provider_ref: null });
  });

  it("releases the remaining share once after a pre-transfer dispute is won", async () => {
    const w = world(true);
    w.set({ disputed: true, dispute: "open", refunded: 5150 });
    await w.run();
    expect(w.sent).toEqual([]);
    w.set({ dispute: "won" });
    await w.run();
    await w.run();
    expect(w.sent).toEqual([4250]);
    expect(w.restores).toEqual([]);
  });

  it("stops for review when a prior transfer might have completed", async () => {
    const w = world(true);
    w.prior();
    w.set({ refunded: 5150 });
    await expect(w.run()).rejects.toThrow("prior transfer");
    expect(w.sent).toEqual([]);
    expect(w.row().reversed_cents).toBe(0);
  });

  it("does not repay an unexplained reversal or touch a mismatched charge", async () => {
    const w = world();
    w.manualReversal();
    await expect(w.run()).rejects.toThrow("Unexpected reversal");
    w.set({ id: "pi_wrong", refunded: 10300 });
    await expect(w.run()).rejects.toThrow("eligible");
    expect(w.held()).toBe(8000);
    expect(w.restores).toEqual([]);
  });
});

describe("card disputes and the seller's share", () => {
  it("takes the share back while a dispute is open, and sends it back once when the platform wins", async () => {
    const w = world();
    w.set({ disputed: true, dispute: "open" });
    await w.run();
    expect(w.held()).toBe(0);
    expect(w.row()).toMatchObject({ reversed_cents: 8500, status: "reversed" });

    w.set({ dispute: "won" }); // Stripe keeps charge.disputed true after a win
    expect(await w.run()).toEqual({ state: "restored" });
    expect(w.held()).toBe(8500);
    expect(w.row()).toMatchObject({ restore_ref: "tr_restore", restored_cents: 8500, reversed_cents: 0, status: "transferred" });

    await w.run(); await w.run(); // later reconciliation runs change nothing
    expect(w.restores).toEqual([8500]);
    expect(w.held()).toBe(8500);
  });

  it("stops before sending a restoration to a replacement account", async () => {
    const w = world();
    w.set({ disputed: true, dispute: "open" });
    await w.run();
    w.changedAccount();
    w.set({ dispute: "won" });
    await expect(w.run()).rejects.toThrow("account changed");
    expect(w.restores).toEqual([]);
  });

  it("keeps the share taken back when the dispute is lost", async () => {
    const w = world();
    w.set({ disputed: true, dispute: "open" }); await w.run();
    w.set({ dispute: "lost" }); await w.run(); await w.run();
    expect(w.held()).toBe(0);
    expect(w.restores).toEqual([]);
  });

  it("takes a later refund out of the restored transfer first", async () => {
    const w = world();
    w.set({ disputed: true, dispute: "open" }); await w.run();
    w.set({ dispute: "won" }); await w.run();
    w.set({ refunded: 5150 }); // half the charge refunded after the win
    await w.run();
    expect(w.held()).toBe(4250);
    expect(w.row()).toMatchObject({ reversed_cents: 4250, status: "reversed" });
  });

  it("leaves the seller paid when a bank inquiry never took the money", async () => {
    const w = world();
    w.set({ disputed: true, dispute: disputeStateFromStatuses(["warning_needs_response"]) });
    await w.run();
    expect(w.held()).toBe(8500);
  });
});

describe("dispute state", () => {
  it("counts the worst dispute, and treats an unknown status on a disputed charge as open", () => {
    expect(disputeStateFromStatuses(["won", "needs_response"])).toBe("open");
    expect(disputeStateFromStatuses(["under_review"])).toBe("open");
    expect(disputeStateFromStatuses(["appeal_needs_response", "won"])).toBe("open");
    expect(disputeStateFromStatuses(["appeal_under_review"])).toBe("open");
    expect(disputeStateFromStatuses(["unknown"])).toBe("open");
    expect(disputeStateFromStatuses([])).toBe("open");
    expect(disputeStateFromStatuses(["lost", "won"])).toBe("lost");
    expect(disputeStateFromStatuses(["won"])).toBe("won");
    expect(disputeStateFromStatuses(["warning_closed", "prevented"])).toBe("none");
    expect(fundsInDispute({ disputed: true })).toBe(true);
    expect(fundsInDispute({ disputed: true, dispute: "won" })).toBe(false);
  });

  it("lets a first transfer go out after a won dispute, but not during one", () => {
    const payout: PayoutRow = { id: "p1", contract_id: "c1", operator_profile_id: "seller", payment_intent_id: "pi_1", net_cents: 8500, currency: "USD", provider_ref: null, status: "pending" };
    expect(() => assertTransferable({ ...paid, disputed: true, dispute: "won" }, payout)).not.toThrow();
    expect(() => assertTransferable({ ...paid, disputed: true, dispute: "open" }, payout)).toThrow();
    const { dispute: _unknown, ...noStatus } = paid;
    expect(() => assertTransferable({ ...noStatus, disputed: true }, payout)).toThrow();
  });
});
