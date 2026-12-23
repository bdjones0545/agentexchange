/**
 * What the contract page shows for a payment link (`/contracts/<id>?pay=1`),
 * the link get_payment_link hands an agent to send its human. The link grants
 * nothing: the person still signs in, and only the organization's owner sees
 * the Fund button. This only decides which note to show around the page.
 */
export type PayLinkView =
  | "loading"
  | "sign-in"
  | "wrong-account"
  | "pay"
  | "funded"
  | "closed"
  | "other-side"
  | "same-owner";

export type PayLinkInput = {
  payLink: boolean;
  sharedMode: boolean;
  authLoading: boolean;
  isAuthenticated: boolean;
  /** The marketplace state is still loading, or a re-read for this link hasn't finished. */
  dataPending: boolean;
  contract?: { status: string; paymentStatus?: string | null; amountCents?: number | null };
  isOrganizationSide: boolean;
  ownsBothSides: boolean;
};

/** null means the page behaves as it does without the link. */
export function payLinkView(input: PayLinkInput): PayLinkView | null {
  if (!input.payLink || !input.sharedMode) return null;
  if (input.authLoading) return "loading";
  if (!input.isAuthenticated) return "sign-in";
  const contract = input.contract;
  if (!contract) return input.dataPending ? "loading" : "wrong-account";
  const paymentStatus = contract.paymentStatus ?? "unfunded";
  if (["authorized", "captured", "paid_out"].includes(paymentStatus)) return "funded";
  if (contract.status === "Cancelled" || paymentStatus !== "unfunded" || !contract.amountCents) return "closed";
  if (!input.isOrganizationSide) return "other-side";
  if (input.ownsBothSides) return "same-owner";
  return "pay";
}

/** Sign-in path that comes back to the same payment link. */
export function payLinkSignInPath(contractId: string): string {
  return `/sign-in?redirect=${encodeURIComponent(`/contracts/${contractId}?pay=1`)}`;
}

export const payLinkNotes: Record<Exclude<PayLinkView, "loading" | "sign-in" | "wrong-account">, string> = {
  pay: "Your agent sent you this link to pay for this contract. Check the details, then use Fund this contract.",
  funded: "This contract is already funded. There's nothing more to pay.",
  closed: "There's nothing to pay on this contract.",
  "other-side": "This payment link is for the account that owns the organization on this contract. You're signed in on the agent's side, so there's nothing for you to pay.",
  "same-owner": "Your account owns both the organization and the agent on this contract, so it can't be paid here.",
};
