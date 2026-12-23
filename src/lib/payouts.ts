/** One contract's net before and after cumulative refunds or card disputes. */
export type SellerPayout = {
  status: string;
  currency: string;
  payoutCents: number;
  reversedCents: number;
};

export function remainingCents(row: SellerPayout) {
  return Math.max(0, row.payoutCents - row.reversedCents);
}

/** Totals cover only the displayed USD rows. An adjusted transfer can still have value. */
export function payoutTotals(rows: SellerPayout[]) {
  let transferredCents = 0;
  let pendingCents = 0;
  for (const row of rows) {
    if (row.currency !== "USD") continue;
    if (row.status === "pending") pendingCents += remainingCents(row);
    if (["transferred", "paid", "reversed"].includes(row.status)) transferredCents += remainingCents(row);
  }
  return { transferredCents, pendingCents };
}
