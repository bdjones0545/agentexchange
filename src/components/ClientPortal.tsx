import { useState } from "react";
import { Link } from "react-router-dom";
import { useAgencyBilling } from "../lib/useAgencyBilling";
import { useAgencyPlan } from "../lib/useAgencyPlan";
import { hasAgency, readPlan } from "../lib/agency";
import { copyText } from "../lib/deliverableExport";
import { newAccess, portalTime, PortalError, sharedReport, type Access, type Selection, type SharedReport } from "../lib/portal";
import { portalRequest, usePortal } from "../lib/usePortal";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

const textLink = "text-sm font-semibold text-ae-primary hover:underline";
const muted = "text-sm leading-6 text-ae-text-muted";

export function savedAccess(key: string): Access | undefined {
  try {
    const access = JSON.parse(localStorage.getItem(key) ?? "null");
    if (/^[a-f0-9]{64}$/.test(access?.owner) && /^[a-f0-9]{64}$/.test(access?.guest)) return access;
  } catch { /* Creation checks storage before publishing. */ }
}

type Props = { selection: Selection; storageKey: string; draft: SharedReport; ready: boolean; restore: (report: SharedReport) => boolean };

export function ClientPortal({ selection, storageKey, draft, ready, restore }: Props) {
  const { profile, agency, plan, error } = useAgencyPlan();
  const live = useAgencyBilling();
  const [access, setAccess] = useState(() => savedAccess(storageKey));
  const [expanded, setExpanded] = useState(!!access);
  const [days, setDays] = useState(7);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function create() {
    if (!ready || busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (live.restricted || (profile && !hasAgency(readPlan(localStorage, profile)))) {
        setNotice("Check your Agency plan before creating another link.");
        return;
      }
      const keys = await newAccess();
      const report = sharedReport(draft);
      if (localStorage.getItem(storageKey)) {
        setNotice("Another link exists. Reload to manage it.");
        return;
      }
      localStorage.setItem(storageKey, JSON.stringify(keys));
      try {
        await portalRequest({ action: "create", ...selection, ...keys, report, days });
      } catch (e) {
        if (e instanceof PortalError) localStorage.removeItem(storageKey);
        else setAccess(keys);
        throw e;
      }
      setAccess(keys);
    } catch (e) {
      setNotice(e instanceof PortalError ? e.message : "Couldn’t create the link. Check browser storage and try again.");
    } finally {
      setBusy(false);
    }
  }
  function forget() {
    if (savedAccess(storageKey)?.guest === access?.guest) localStorage.removeItem(storageKey);
    setAccess(undefined);
    setNotice("The previous link is inactive.");
  }

  return (
    <section aria-label="Client portal" className="space-y-3 rounded-xl border border-ae-primary/20 bg-ae-primary/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Client portal</h2>
        <button className={textLink} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide" : access ? "Manage link" : "Share for review →"}
        </button>
      </div>
      {expanded && (access ? (
        <ManagePortal selection={selection} key={access.guest} access={access} draft={draft} ready={ready} restore={restore} forget={forget} />
      ) : live.restricted || (profile && !agency) ? (
        <div className={muted}>
          {live.error || error || (!plan && !live.status ? "Checking plan…" : "Create private review links and collect client feedback with Agency.")}
          {" "}<Link to="/contracts/agency" target="_blank" rel="noopener" className={textLink}>View plan ↗</Link>
        </div>
      ) : (
        <>
          <p className={muted}>Share the preview with {draft.client}. Anyone with the link can read, download and respond. {import.meta.env.DEV ? "This local link works only on this computer." : "Use this browser to update or revoke the link."}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm font-medium">
              <span>Link expires in</span>
              <select className="ax-input" value={days} onChange={event => setDays(Number(event.target.value))}>
                <option value="1">24 hours</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
              </select>
            </label>
            <PrimaryButton onClick={() => void create()} disabled={!ready || busy}>{busy ? "Creating…" : "Create private link"}</PrimaryButton>
          </div>
          {!ready && <p className={muted}>Choose approved work and enter a title first.</p>}
          {notice && <p className={muted} role="status">{notice}</p>}
        </>
      ))}
    </section>
  );
}

function ManagePortal({ selection, draft, ready, access, forget, restore }: Omit<Props, "storageKey"> & { access: Access; forget: () => void }) {
  const { portal, setPortal, unavailable, offline, refresh } = usePortal(access.guest);
  const [confirm, setConfirm] = useState<"update" | "revoke" | "restore" | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const link = window.location.origin + "/review.html#" + access.guest;
  async function apply() {
    if (busy || !portal || !confirm) return;
    setBusy(true);
    setNotice("");
    try {
      if (confirm === "restore") {
        setNotice(restore(portal.report) ? "Shared version restored in the editor." : "Some shared work is no longer available for this client.");
      } else if (confirm === "revoke") {
        await portalRequest({ action: "revoke", ...access });
        forget();
      } else if (ready) {
        setPortal(await portalRequest({ action: "update", ...selection, ...access, version: portal.version, report: sharedReport(draft) }));
        setNotice("The revised report is available at the same link.");
      }
    } catch (e) {
      setNotice(e instanceof PortalError ? e.message : "Couldn’t save this change. Try again.");
      await refresh();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }
  if (unavailable) return <div className={muted}>Link expired or revoked. <button className={textLink} onClick={forget}>Set up a new link</button></div>;
  if (offline) return <div className={muted}>Can’t reach the portal. <button className={textLink} onClick={() => void refresh()}>Retry</button></div>;
  if (!portal) return <p role="status" className={muted}>Checking the shared report…</p>;
  const { reply } = portal;
  let changed = false;
  try { changed = ready && JSON.stringify(sharedReport(draft)) !== JSON.stringify(portal.report); }
  catch { return <p role="alert">The preview exceeds the sharing limits. Reduce your selection.</p>; }
  return (
    <>
      <div className="space-y-1 text-sm [overflow-wrap:anywhere]" aria-live="polite">
        <p className="font-medium text-ae-primary">{reply ? reply.decision === "approved" ? "Report approved" : "Changes requested" : "Awaiting review"} · Version {portal.version}</p>
        <p>{portal.report.title}</p>
        {reply && <p className={muted}>Received {portalTime(reply.at)} · Report feedback only</p>}
        {reply?.note && <blockquote className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ae-background/70 p-3 leading-6">{reply.note}</blockquote>}
        <p className={muted}>Expires {portalTime(portal.expires)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <a className={textLink} href={link} target="_blank" rel="noreferrer noopener">Open client view ↗</a>
        <button className={textLink} onClick={async () => setNotice(await copyText(link) ? "Link copied." : "Use Open client view and copy the address.")}>Copy link</button>
        <button className="text-sm text-ae-text-muted hover:underline" onClick={() => setConfirm("revoke")}>Revoke link</button>
      </div>
      {(changed || !ready) && !confirm && <div className="space-y-2 border-t border-white/10 pt-3">
        <p className={muted}>The preview differs from the shared version. Your edits stay private until you update the link.</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {changed && <button className={textLink} onClick={() => setConfirm("update")}>Update shared report</button>}
          <button className={textLink} onClick={() => setConfirm("restore")}>Restore shared version</button>
        </div>
      </div>}
      {confirm && <div className="space-y-3">
        <p className={muted}>{confirm === "restore" ? "Replace your draft and current branding with the shared version? Saved brand settings will stay the same." : confirm === "revoke" ? "This removes the shared report and its response. Downloaded copies stay with the client." :
          "Replace the shared report with this preview? The current response will be cleared for a new review."}</p>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton disabled={busy} onClick={() => setConfirm(null)}>Cancel</SecondaryButton>
          <PrimaryButton disabled={busy || (confirm === "update" && !changed)} onClick={() => void apply()}>
            {confirm === "restore" ? "Restore draft" : confirm === "revoke" ? "Confirm revocation" : "Share version " + (portal.version + 1)}
          </PrimaryButton>
        </div>
      </div>}
      {notice && <p role="status" className={muted}>{notice}</p>}
    </>
  );
}
