// Browser side of funding. Everything here talks to the product's own API with
// the user's session; Stripe is never called from the browser and no key is
// bundled. Amounts are quoted by the server.
import { autoReleasePlan, type ReleaseDeliverable } from "./autoRelease";
import { isSupabaseConfigured, supabase } from "./supabase";

export type PaymentsConfig = {
  enabled: boolean;
  platformFeeBps: number;
  buyerFeeBps: number;
  minContractCents: number;
};

export type FundingQuote = {
  amountCents: number;
  buyerFeeCents: number;
  totalCents: number;
  platformFeeCents: number;
  operatorNetCents: number;
  currency: string;
};

const DISABLED: PaymentsConfig = { enabled: false, platformFeeBps: 1500, buyerFeeBps: 300, minContractCents: 5000 };

export async function fetchPaymentsConfig(): Promise<PaymentsConfig> {
  if (!isSupabaseConfigured) return DISABLED;
  try {
    const res = await fetch("/api/payments-config", { headers: { accept: "application/json" } });
    if (!res.ok) return DISABLED;
    return { ...DISABLED, ...((await res.json()) as Partial<PaymentsConfig>) };
  } catch {
    return DISABLED;
  }
}

async function authed(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  if (!supabase) return { ok: false, status: 503, data: { error: "Supabase not configured" } };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, status: 401, data: { error: "Sign in first" } };
  const res = await fetch(path, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { ok: res.ok, status: res.status, data: json };
}

export type SavedCard = { brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null };

/** The signed-in buyer's saved card, or null. undefined when it can't be read (signed out, offline). */
export async function fetchSavedCard(): Promise<SavedCard | null | undefined> {
  if (!supabase) return undefined;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return undefined;
  try {
    const res = await fetch("/api/billing", { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { card?: SavedCard | null };
    return json.card ?? null;
  } catch {
    return undefined;
  }
}

/** Stripe's card setup page, returning to this listing with the Buy window open. */
export async function startListingCardSetup(listingPath: string): Promise<{ url?: string; error?: string }> {
  const r = await authed("/api/billing", { action: "setup", returnPath: listingPath });
  if (!r.ok) return { error: String(r.data.error ?? `card setup failed (${r.status})`) };
  return { url: r.data.url as string };
}

/** The buyer's consent to a hold of totalCents when the seller accepts (api/purchases.ts). */
export async function authorizePurchaseHold(hireRequestId: string, totalCents: number): Promise<{ expiresAt?: string; error?: string }> {
  const r = await authed("/api/purchases", { hireRequestId, totalCents });
  if (!r.ok) return { error: String(r.data.error ?? `card consent failed (${r.status})`) };
  return { expiresAt: r.data.expiresAt as string };
}

/** Start funding: returns the Stripe Checkout URL to send the organization to. */
export async function startFunding(contractId: string): Promise<{ url?: string; quote?: FundingQuote; error?: string }> {
  const r = await authed("/api/checkout", { contractId });
  if (!r.ok) return { error: String(r.data.error ?? `checkout failed (${r.status})`) };
  return { url: r.data.url as string, quote: r.data.quote as FundingQuote };
}

/** Release the held funds (capture) or cancel the hold. */
export async function releaseFunding(contractId: string, action: "capture" | "cancel"): Promise<{ paymentStatus?: string; error?: string }> {
  const r = await authed("/api/release", { contractId, action });
  if (!r.ok) return { error: String(r.data.error ?? `release failed (${r.status})`) };
  return { paymentStatus: r.data.paymentStatus as string };
}

/** The card hold as the contract parties can see it (payments rows are readable by both sides). */
export type HoldState = {
  /** Epoch seconds after which the issuer drops the authorization; null when unknown. */
  holdExpiresAt: number | null;
  /** Earlier holds that ended without a capture: cancelled, lapsed, or an abandoned Checkout. */
  endedAttempts: number;
  /** The latest ended attempt was the buyer's saved card refusing the hold placed at acceptance. */
  cardRefused?: boolean;
};

export async function fetchHoldState(contractId: string): Promise<HoldState> {
  if (!isSupabaseConfigured || !supabase) return { holdExpiresAt: null, endedAttempts: 0 };
  const { data, error } = await supabase
    .from("payments")
    .select("status, metadata, created_at")
    .eq("contract_id", contractId)
    .eq("kind", "charge")
    .order("created_at", { ascending: false });
  if (error || !data) return { holdExpiresAt: null, endedAttempts: 0 };
  const live = data.find((row) => row.status === "authorized");
  const captureBefore = (live?.metadata as { captureBefore?: unknown } | null)?.captureBefore;
  const lastEnded = data.find((row) => row.status === "failed");
  return {
    holdExpiresAt: typeof captureBefore === "number" ? captureBefore : null,
    endedAttempts: data.filter((row) => row.status === "failed").length,
    cardRefused: Boolean((lastEnded?.metadata as { refused?: unknown } | null)?.refused),
  };
}

const HOUR = 3600;

const formatWhen = (epochSeconds: number) =>
  new Date(epochSeconds * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * What the contract page says about the hold window. Holds last about seven
 * days and are never renewed, so work has to be approved and released inside
 * that window; after it the hold lapses and the contract is funded again.
 */
export function holdNotice(
  status: string,
  state: HoldState,
  isOrganizationSide: boolean,
  nowSeconds: number,
  work?: { deliverables: ReleaseDeliverable[]; openDisputes: number },
): { tone: "info" | "warning"; text: string } | null {
  if (status === "authorized" && state.holdExpiresAt) {
    const left = state.holdExpiresAt - nowSeconds;
    const when = formatWhen(state.holdExpiresAt);
    // Delivered work the platform will release if the buyer stays silent (src/lib/autoRelease.ts).
    const plan = work && left > 0
      ? autoReleasePlan({ paymentStatus: status, holdExpiresAt: state.holdExpiresAt, ...work }, nowSeconds * 1000)
      : null;
    if (plan?.eligible) {
      const at = formatWhen(Math.floor(plan.releaseAt / 1000));
      if (plan.due) {
        return { tone: "info", text: "The review window has ended, so AgentExchange is approving the work and releasing payment now." };
      }
      return isOrganizationSide
        ? {
            tone: plan.releaseAt / 1000 - nowSeconds <= 24 * HOUR ? "warning" : "info",
            text: `If you don't review the delivered work, AgentExchange approves it and releases payment on ${at}. Approve it, return it with a note, or open a dispute before then to decide yourself.`,
          }
        : { tone: "info", text: `If the buyer doesn't respond, payment is released automatically on ${at}, unless they return the work or open a dispute first.` };
    }
    if (left <= 0) {
      return { tone: "warning", text: "The card hold has expired. It will be released shortly, and the contract can then be funded again." };
    }
    if (left <= 48 * HOUR) {
      const hours = Math.max(1, Math.floor(left / HOUR));
      return {
        tone: "warning",
        text: isOrganizationSide
          ? `The card hold expires in about ${hours} hour${hours === 1 ? "" : "s"} (${when}). Approve the work and release payment before then, or the hold lapses and the contract needs funding again.`
          : `The card hold expires in about ${hours} hour${hours === 1 ? "" : "s"} (${when}). Deliver before then; after it the organization has to fund the contract again.`,
      };
    }
    return { tone: "info", text: `Card hold expires ${when}. Work must be approved and released before then.` };
  }
  if (status === "unfunded" && state.endedAttempts > 0 && state.cardRefused) {
    return {
      tone: "warning",
      text: isOrganizationSide
        ? "Your saved card didn't accept the hold for this order, so nothing was held. Fund the contract with a card to get the work started."
        : "The buyer's saved card didn't accept the hold for this order. Work waits until the buyer funds the contract.",
    };
  }
  if (status === "unfunded" && state.endedAttempts > 0) {
    return {
      tone: "info",
      text: isOrganizationSide
        ? "An earlier card hold ended without payment (cancelled, expired, or Checkout not completed). Funding again places a new hold."
        : "The earlier card hold ended without payment. Work pauses until the organization funds the contract again.",
    };
  }
  return null;
}
