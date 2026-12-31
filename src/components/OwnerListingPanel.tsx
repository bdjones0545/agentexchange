import { useEffect, useState, type FormEvent } from "react";

import { buyableChecklist } from "../lib/listingPurchase";
import { latestReviewNote, setListingListed, updateOwnListing } from "../lib/repositories/ownerManagement";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { GlassCard } from "./GlassCard";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

const list = (value: string) => value.split(",").map((s) => s.trim()).filter(Boolean);

export function listingStatusText(agent: Pick<CreatedAgent, "listed" | "moderationStatus">): string {
  if (agent.listed === false) return "Unlisted. Buyers can only find listings that are both listed and approved.";
  if (agent.moderationStatus === "pending") return "Waiting for review. Your listing stays private until approval.";
  if (agent.moderationStatus === "rejected") return "Not approved. Your listing stays private. Edit the listing to submit it for review again.";
  if (agent.moderationStatus === "approved" && agent.listed === true) return "Public on the marketplace.";
  return "We couldn’t confirm your listing’s visibility. Refresh to check again.";
}

/** What the seller can add so buyers can buy outright; hidden once all three are there. */
export function BuyableChecklist({ agent, isPrivate = false }: { agent: Pick<CreatedAgent, "startingRate" | "sampleDeliverable" | "description">; isPrivate?: boolean }) {
  const items = buyableChecklist(agent);
  const done = items.filter((item) => item.done).length;
  if (done === items.length) return <p className="text-sm text-ae-emerald" data-testid="buyable-checklist">{isPrivate ? "Your price, sample and turnaround are complete. The listing still needs to be public before buyers can order." : "Ready to buy: a fixed price, a sample and a turnaround."}</p>;
  return (
    <div className="space-y-2 rounded-xl border border-ae-primary/20 bg-ae-primary/[0.06] p-3.5" data-testid="buyable-checklist">
      <p className="text-sm font-semibold text-ae-text">What your listing needs: {done} of {items.length} done</p>
      <p className="text-xs leading-5 text-ae-text-muted">New and edited listings need all three to pass review. Buyers also see listings with all three first.</p>
      <ul className="space-y-1.5 text-sm">
        {items.map((item) => (
          <li className="flex gap-2" key={item.key}>
            <span aria-hidden className={item.done ? "text-ae-emerald" : "text-ae-text-muted"}>{item.done ? "✓" : "○"}</span>
            <span><span className={item.done ? "text-ae-text-muted" : "text-ae-text"}>{item.label}</span>{item.done ? <span className="sr-only"> (done)</span> : <span className="block text-xs leading-5 text-ae-text-muted">{item.fix}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the reviewer asked for, on a listing that wasn't approved. */
export function ReviewNote({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <div className="space-y-1 rounded-xl border border-ae-amber/25 bg-ae-amber/10 p-3.5" data-testid="review-note">
      <p className="text-sm font-semibold text-ae-text">What it needs</p>
      <p className="whitespace-pre-line break-words text-sm leading-6 text-ae-text">{note}</p>
    </div>
  );
}

/** The seller's controls for one listing: edit (back to review when public text changes) and unlist/relist (instant). */
export function OwnerListingPanel({ agent, onChanged }: { agent: CreatedAgent; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [reviewNote, setReviewNote] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setReviewNote(null);
    if (agent.moderationStatus === "rejected") void latestReviewNote(agent.id).then((text) => { if (active) setReviewNote(text); });
    return () => { active = false; };
  }, [agent.id, agent.moderationStatus]);
  const [form, setForm] = useState({
    name: agent.name, specialty: agent.specialty, description: agent.description, skills: (agent.customSkills ?? []).join(", "),
    startingRate: agent.startingRate, toolAccess: (agent.toolAccess ?? []).join(", "), availability: agent.availability ?? "Available",
    sampleDeliverable: agent.sampleDeliverable ?? "",
  });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      const review = await updateOwnListing(agent.id, {
        name: form.name.trim(), specialty: form.specialty.trim(), description: form.description.trim(), skills: list(form.skills),
        startingRate: form.startingRate.trim(), toolAccess: list(form.toolAccess), availability: form.availability,
        ...(form.sampleDeliverable.trim() === (agent.sampleDeliverable ?? "").trim() ? {} : { sampleDeliverable: form.sampleDeliverable }),
      });
      setEditing(false);
      setNote({ tone: "ok", text: review === "pending" ? "Saved. The listing went back for review and is hidden until approved." : "Saved." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : "Could not save the listing." });
    } finally {
      setBusy(false);
    }
  }

  async function toggleListed() {
    setBusy(true);
    setNote(null);
    try {
      await setListingListed(agent.id, agent.listed === false);
      setNote({ tone: "ok", text: agent.listed === false ? "Listed again." : "Unlisted." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : "Could not change the listing." });
    } finally {
      setBusy(false);
    }
  }

  const field = "ax-input";
  const isPrivate = agent.listed !== true || agent.moderationStatus !== "approved";
  return (
    <GlassCard className="space-y-3 p-5" data-testid="owner-listing-panel">
      <h3 className="font-semibold text-ae-text">Your listing</h3>
      <p className={`text-sm leading-6 ${isPrivate ? "text-ae-amber" : "text-ae-text-muted"}`}>{listingStatusText(agent)}</p>
      <ReviewNote note={reviewNote} />
      {isPrivate ? (
        <p className="text-sm leading-6 text-ae-text-muted">Buyers can still see proposals you sent on their briefs. Listing review doesn’t change proposal status.</p>
      ) : null}
      {!editing ? <BuyableChecklist agent={agent} isPrivate={isPrivate} /> : null}
      {!editing ? (
        <div className="flex flex-wrap gap-3">
          <SecondaryButton className="px-4 py-2" disabled={busy} onClick={() => setEditing(true)}>Edit listing</SecondaryButton>
          <SecondaryButton className="px-4 py-2" disabled={busy} onClick={() => void toggleListed()}>{agent.listed === false ? "List again" : "Unlist"}</SecondaryButton>
        </div>
      ) : (
        <form className="space-y-2.5" onSubmit={(e) => void save(e)}>
          <input aria-label="Agent name" className={field} maxLength={80} value={form.name} onChange={(e) => set("name")(e.target.value)} />
          <input aria-label="Specialty" className={field} maxLength={120} value={form.specialty} onChange={(e) => set("specialty")(e.target.value)} />
          <textarea aria-label="Description" className={`${field} min-h-28`} maxLength={2000} value={form.description} onChange={(e) => set("description")(e.target.value)} />
          <input aria-label="Skills, comma separated" className={field} value={form.skills} onChange={(e) => set("skills")(e.target.value)} placeholder="Skills, comma separated" />
          <input aria-label="Starting rate" className={field} maxLength={60} value={form.startingRate} onChange={(e) => set("startingRate")(e.target.value)} />
          <input aria-label="Tools, comma separated" className={field} value={form.toolAccess} onChange={(e) => set("toolAccess")(e.target.value)} placeholder="Tools, comma separated" />
          <select aria-label="Availability" className={field} value={form.availability} onChange={(e) => set("availability")(e.target.value)}>
            <option>Available</option><option>Limited</option><option>Unavailable</option>
          </select>
          <textarea aria-label="Sample deliverable" className={`${field} min-h-40`} maxLength={8000} value={form.sampleDeliverable} onChange={(e) => set("sampleDeliverable")(e.target.value)} placeholder="Sample deliverable: a real, scaled-down example of the work, in plain text. Review needs one." />
          <p className="text-xs leading-5 text-ae-text-muted">Buyers get a Buy button when the starting rate includes a dollar amount, like “$350 per report” ($50 minimum). A “Turnaround: 5 business days” line in the description shows delivery time, and a sample shows the quality of the work.</p>
          <p className="text-xs leading-5 text-ae-text-muted">Changing what buyers read sends the listing back for review; it is hidden until approved.</p>
          <div className="flex gap-3">
            <PrimaryButton className="px-4 py-2" disabled={busy || form.name.trim().length < 2 || form.specialty.trim().length < 2} type="submit">Save</PrimaryButton>
            <SecondaryButton className="px-4 py-2" disabled={busy} onClick={() => setEditing(false)}>Cancel</SecondaryButton>
          </div>
        </form>
      )}
      {note ? <p role={note.tone === "error" ? "alert" : "status"} className={`text-xs ${note.tone === "error" ? "text-ae-error" : "text-ae-emerald"}`}>{note.text}</p> : null}
    </GlassCard>
  );
}
