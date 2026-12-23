import { forget, remember, restore } from "../lib/recovery";
import { countStep } from "../lib/acquisition";
import { useEffect, useId, useState, type FormEvent } from "react";

import { PURCHASE_NOTE_MAX, listingPriceCents, type PurchasableListing } from "../lib/listingPurchase";
import { formatCents } from "../lib/money";
import { fetchPaymentsConfig, fetchSavedCard, startListingCardSetup, type SavedCard } from "../lib/payments";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

/** What the buyer pays when funding: the price plus the service fee. */
export function buyerTotals(priceCents: number, buyerFeeBps: number) {
  const feeCents = Math.round((priceCents * buyerFeeBps) / 10_000);
  return { priceCents, feeCents, totalCents: priceCents + feeCents };
}

type BuyListingModalProps = {
  listing: PurchasableListing & { avatarInitials?: string };
  isOpen: boolean;
  onClose: () => void;
  onBought?: () => void;
  /** Organization names the buyer already uses, newest first. */
  knownOrganizations?: string[];
  scheduled?: {
    organizationId: string;
    limit: number;
    approve: (total: number, send: () => Promise<boolean>) => Promise<boolean>;
  };
  initialNote?: string;
  resumeConcierge?: boolean;
  continueDraft?: boolean;
  repeatDraft?: { organizationId?: string; organization: string; note: string };
  /** Back from Stripe's card setup, started from this window. */
  cardSetup?: "saved" | "cancelled" | null;
};

/** What the buyer typed, kept across the trip to Stripe's card page. */
const draftKey = (listingId: string, buyerId: string) => `ax-buy-draft:${buyerId}:${listingId}`;

function readDraft(key: string): { organizationId?: string; organization?: string; note?: string } {
  try {
    const raw = window.sessionStorage.getItem(key);
    const saved=raw ? JSON.parse(raw) : null;
    if (saved?.until>Date.now() && typeof saved.organization==="string" && typeof saved.note==="string") return saved;
    if (raw) window.sessionStorage.removeItem(key);
    return {};
  } catch {
    return {};
  }
}

const cardName = (card: SavedCard) =>
  `${card.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "Card"} ending ${card.last4 ?? "····"}`;

/**
 * Buy a fixed-price listing at its listed price in one visit. With payments on,
 * the buyer picks a saved card (or saves one through Stripe and comes back
 * here) and agrees to a hold when the seller accepts within 24 hours; nothing
 * is held before that. With payments off, it is a request the buyer funds
 * after acceptance.
 */
export function BuyListingModal({ listing, isOpen, onClose, onBought, knownOrganizations = [], initialNote, resumeConcierge, continueDraft, repeatDraft, scheduled, cardSetup = null }: BuyListingModalProps) {
  const titleId = useId();
  const { buyListing, currentProfileId, isSharedMode } = useAgentExchange();
  useEffect(()=>{ if (isOpen) countStep("start",listing.id); },[isOpen,listing.id]);
  const storageKey = !scheduled && currentProfileId ? draftKey(listing.id, currentProfileId) : null;
  const [draft] = useState(() => repeatDraft ?? (continueDraft ? restore(currentProfileId,listing.id,"buy") : undefined) ?? (cardSetup && storageKey ? readDraft(storageKey) : {}));
  const [organization, setOrganization] = useState(draft.organization ?? knownOrganizations[0] ?? "");
  const handoff = "ax-concierge:" + listing.id;
  const [note, setNote] = useState(() => {
    if (draft.note != null || initialNote) return draft.note ?? initialNote ?? "";
    if (resumeConcierge && currentProfileId) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(handoff) ?? "null");
        if (saved?.until > Date.now() && typeof saved.note === "string") return String(saved.note).slice(0,160);
      } catch { /* Storage may be unavailable. */ }
    }
    return "";
  });
  useEffect(() => {
    if (resumeConcierge && currentProfileId) {
      try { sessionStorage.removeItem(handoff); } catch { /* The form still works. */ }
    }
  }, [resumeConcierge, currentProfileId, handoff]);
  const [edited,setEdited] = useState(false);
  const organizationId = draft.organization === organization ? draft.organizationId : undefined;
  useEffect(()=>{
    if (edited && isOpen && !scheduled) remember(currentProfileId,listing.id,"buy","details",{organization,note,organizationId});
  },[currentProfileId,listing.id,isOpen,edited,scheduled,organization,note,organizationId]);
  const [busy, setBusy] = useState(false);
  const [buyerFeeBps, setBuyerFeeBps] = useState(300);
  const [paymentsOn, setPaymentsOn] = useState(false);
  // undefined: not known (loading, signed out, offline); null: no saved card.
  const [card, setCard] = useState<SavedCard | null | undefined>(undefined);
  // True until the window knows whether this buyer can buy in one step: payments
  // config read and, with payments on, the saved card looked up.
  const [cardLoading, setCardLoading] = useState(true);
  const [cardError, setCardError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    void fetchPaymentsConfig()
      .then((config) => {
        if (!live) return;
        if (Number.isFinite(config.buyerFeeBps)) setBuyerFeeBps(config.buyerFeeBps);
        setPaymentsOn(config.enabled);
        if (!config.enabled) setCardLoading(false);
      })
      .catch(() => {
        if (live) setCardLoading(false);
      });
    return () => {
      live = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !paymentsOn) return;
    let live = true;
    setCardLoading(true);
    // Back from Stripe, the webhook that saves the card can trail the redirect by a few seconds.
    const tries = cardSetup === "saved" ? 8 : 1;
    void (async () => {
      let found: SavedCard | null | undefined;
      for (let attempt = 0; attempt < tries && live; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
        found = await fetchSavedCard();
        if (found) break;
      }
      if (!live) return;
      setCard(found);
      setCardLoading(false);
      if (cardSetup === "saved" && !found) setCardError("Stripe hasn't confirmed your card yet. Wait a moment and reopen this window.");
      if (cardSetup === "cancelled") setCardError("Card setup was cancelled. Nothing was saved.");
    })();
    return () => {
      live = false;
    };
  }, [isOpen, paymentsOn, cardSetup]);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement;
    const title = document.getElementById(titleId);
    title?.focus({ preventScroll: true });
    return () => { if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, [isOpen, titleId]);

  const priceCents = listingPriceCents(listing.startingRate);
  if (!isOpen || !priceCents) return null;
  const totals = buyerTotals(priceCents, buyerFeeBps);
  // One-step Buy needs payments on and a readable card state; otherwise the plain request.
  const oneStep = paymentsOn && card !== undefined;
  const needsCard = oneStep && card === null;
  // While that is being worked out, show the one-step terms rather than flash the old ones.
  const showOneStep = cardLoading || oneStep;
  const overLimit = scheduled && totals.totalCents > scheduled.limit;
  const unavailable = scheduled && isSharedMode && (!paymentsOn || !card);
  const canSubmit = (!isSharedMode || !!currentProfileId) && organization.trim().length >= 2 && !busy && !cardLoading && !overLimit && !unavailable;

  async function addCard() {
    if (!scheduled) remember(currentProfileId,listing.id,"buy","card",{organization,note,organizationId});
    setBusy(true);
    setCardError(null);
    try {
      if (storageKey) window.sessionStorage.setItem(storageKey, JSON.stringify({ organization, note, until:Date.now()+1800000,
        organizationId: draft.organization === organization ? draft.organizationId : undefined }));
    } catch {
      // Private mode: the buyer types it again after the card page.
    }
    const setup = await startListingCardSetup(`/agents/${listing.id}`);
    if (setup.url) {
      window.location.assign(setup.url);
      return;
    }
    setBusy(false);
    setCardError(setup.error ?? "Could not open the card page. Try again.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    if (needsCard) {
      await addCard();
      return;
    }
    setBusy(true);
    const send = () => buyListing({
      listing, organizationName: organization, organizationId: scheduled?.organizationId ??
        (draft.organization === organization ? draft.organizationId : undefined),
      note, holdTotalCents: oneStep ? totals.totalCents : undefined,
    });
    const sent = scheduled ? await scheduled.approve(totals.totalCents, send) : await send();
    setBusy(false);
    if (!sent && !scheduled) remember(currentProfileId,listing.id,"buy","retry",{organization,note,organizationId});
    if (sent) {
      setEdited(false);
      if (currentProfileId && !scheduled) forget(currentProfileId,listing.id);
      setNote("");
      try {
        if (storageKey) window.sessionStorage.removeItem(storageKey);
      } catch {
        // nothing to clear
      }
      onClose();
      onBought?.();
    }
  }

  const submitLabel = busy
    ? needsCard
      ? "Opening Stripe…"
      : "Sending…"
    : scheduled
      ? `Approve one order · ${formatCents(totals.totalCents)}`
      : needsCard
        ? "Add a card to continue"
        : showOneStep
          ? `Buy for ${formatCents(totals.priceCents)}`
          : `Send request for ${formatCents(totals.priceCents)}`;

  return (
    <div onKeyDown={event => { if (event.key === "Escape" && !busy) onClose(); }} aria-labelledby={titleId} aria-modal="true" className="fixed inset-0 z-[60] overflow-y-auto bg-ae-background-deep/70 backdrop-blur-md" role="dialog">
      <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
        <form onChange={()=>setEdited(true)}
          className="ax-pop relative w-full max-w-xl space-y-6 rounded-3xl border border-white/10 bg-gradient-to-b from-ae-surface to-ae-background-deep p-6 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.05),0_40px_120px_-30px_rgb(0_0_0_/_0.9)] sm:p-8"
          onSubmit={(event) => void submit(event)}
        >
          <div className="flex items-start gap-4">
            {listing.avatarInitials ? (
              <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl border border-ae-primary/25 bg-gradient-to-br from-ae-primary/20 to-ae-cyan/10 font-ae-label text-sm font-semibold text-ae-primary">
                {listing.avatarInitials}
              </span>
            ) : null}
            <div className="min-w-0">
              <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">Buy at the listed price</p>
              <h2 tabIndex={-1} id={titleId} className="mt-1 break-words font-ae-display text-2xl font-semibold tracking-tight text-ae-text sm:text-3xl">{listing.name}</h2>
            </div>
          </div>

          {isSharedMode && !currentProfileId ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
              <a className="font-semibold text-ae-primary hover:underline"
                onClick={() => {
                  if (initialNote) {
                    try { sessionStorage.setItem(handoff, JSON.stringify({ note: initialNote, until: Date.now() + 1800000 })); }
                    catch { /* Sign-in still works when storage is blocked. */ }
                  }
                }}
                href={"/sign-in?redirect=" + encodeURIComponent("/agents/" + listing.id + "?buy=1" + (initialNote ? "&concierge=1" : ""))}>Sign in to continue →</a>
            </div>
          ) : <>
          {repeatDraft && (
            <div className="space-y-2 text-sm leading-6 text-ae-text-muted">
              <p className="font-semibold text-ae-text">{repeatDraft.organization ? "Review your previous instructions" : "New client · Blank instructions"}</p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{listing.description || listing.name}</p>
              <p>This creates a separate order. Previous files and messages stay with the original contract.</p>
            </div>
          )}
          <dl className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-ae-text-muted">Price</dt><dd className="tabular-nums text-ae-text">{formatCents(totals.priceCents)}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ae-text-muted">Service fee ({buyerFeeBps / 100}%)</dt><dd className="tabular-nums text-ae-text">{formatCents(totals.feeCents)}</dd></div>
            <div className="flex justify-between gap-4 border-t border-white/[0.08] pt-2 font-semibold"><dt className="text-ae-text">{showOneStep ? "Held on your card when the seller accepts" : "Held on your card when you fund"}</dt><dd className="tabular-nums text-ae-text">{formatCents(totals.totalCents)}</dd></div>
          </dl>

          {scheduled && (
            <div className="space-y-2 text-sm leading-6">
              <p>Per-order limit including fees · {formatCents(scheduled.limit)}</p>
              {overLimit && <p role="alert" className="text-amber-300">This total exceeds your limit. Edit the schedule to change it.</p>}
              {!cardLoading && unavailable && <p role="alert" className="text-amber-300">
                {paymentsOn ? <>Check your <a className="underline" href="/account#payment-settings">saved card</a> and return here to review this order.</> :
                  "Checkout is unavailable. Try again later."}
              </p>}
            </div>
          )}
          {paymentsOn || cardLoading ? (
            <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-ae-text-muted">Card</span>
                {cardLoading ? (
                  <span className="text-ae-text-muted">Checking your saved card…</span>
                ) : card ? (
                  <span className="flex items-center gap-3">
                    <span className="font-semibold text-ae-text">{cardName(card)}</span>
                    {scheduled ? <a className="text-xs text-ae-primary underline" href="/account#payment-settings">Manage cards</a> : (
                      <button className="text-xs font-semibold text-ae-primary underline-offset-2 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void addCard()} type="button">
                        Use a different card
                      </button>
                    )}
                  </span>
                ) : card === null ? (
                  <span className="text-ae-text">None saved yet</span>
                ) : (
                  <span className="text-ae-text-muted">Sign in to use a saved card</span>
                )}
              </div>
              {card ? (
                <p className="leading-6 text-ae-text-muted">
                  When the seller accepts, we place a hold of {formatCents(totals.totalCents)} on this card. If they don't accept within 24 hours, the order is cancelled and nothing is held.
                </p>
              ) : card === null ? (
                <p className="leading-6 text-ae-text-muted">Stripe saves your card and brings you back here. Nothing is held or charged when you save it.</p>
              ) : null}
              {cardError ? <p className="leading-6 text-amber-300" role="status">{cardError}</p> : null}
            </div>
          ) : null}

          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-ae-text-muted">
            {showOneStep ? (
              <>
                <li>The seller has 24 hours to accept at this price. If they don't, the order is cancelled.</li>
                <li>When they accept, we place the hold on your card (a hold, not a charge) and the seller starts the work.</li>
              </>
            ) : (
              <>
                <li>The seller accepts your request at this price.</li>
                <li>You fund the contract: a hold on your card, not a charge.</li>
              </>
            )}
            <li>The work is delivered. You can approve it, send it back or open a dispute. If you don't respond, work that passed the quality check is approved and charged automatically 3 days after delivery, or sooner if the card hold is about to expire (never within 24 hours). The contract page shows the date.</li>
          </ol>

          <label className="block space-y-2">
            <span className="ax-label">Your organization or business name</span>
            <input
              readOnly={!!scheduled}
              autoComplete="organization"
              className="ax-input"
              list={knownOrganizations.length ? `${titleId}-orgs` : undefined}
              maxLength={120}
              onChange={(event) => {
                if (repeatDraft?.organization && note === repeatDraft.note && event.target.value !== repeatDraft.organization) setNote("");
                setOrganization(event.target.value);
              }}
              placeholder="Example: Acme Fitness"
              required
              value={organization}
            />
            {knownOrganizations.length ? (
              <datalist id={`${titleId}-orgs`}>
                {knownOrganizations.map((name) => <option key={name} value={name} />)}
              </datalist>
            ) : null}
          </label>

          <label className="block space-y-2">
            <span className="ax-label">What should the seller know? (optional)</span>
            <textarea
              className="ax-input min-h-28"
              maxLength={PURCHASE_NOTE_MAX}
              onChange={(event) => setNote(event.target.value)}
              placeholder="The details the listing asks for under &quot;What I need from you&quot;."
              value={note}
            />
            <span className="block text-xs leading-5 text-ae-text-muted">
              Saved with your purchase. Don't include passwords, payment details or private documents; share those in the contract thread once the seller accepts.
            </span>
          </label>

          <div className="flex flex-col-reverse gap-3 border-t border-white/[0.06] pt-5 sm:flex-row sm:justify-end">
            <SecondaryButton disabled={busy} onClick={onClose}>Cancel</SecondaryButton>
            <PrimaryButton disabled={!canSubmit} type="submit">
              {submitLabel}
            </PrimaryButton>
          </div>
          </>}
        </form>
      </div>
    </div>
  );
}
