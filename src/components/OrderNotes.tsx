import { useId, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { countStep, trackChannel } from "../lib/acquisition";
import { guestDestination, saveGuestDraft, type GuestFlow } from "../lib/guestOrder";
import { orderGuidance } from "../lib/orderGuidance";
import { PURCHASE_NOTE_MAX, turnaround, type PurchasableListing } from "../lib/listingPurchase";
import { SCOPE_LIMIT } from "../lib/privateRequest";

// A shared order link can be the first page a buyer sees. Let them inspect
// the advertised work without abandoning the form or losing their draft.
export function OrderScope({listing}: {listing: PurchasableListing & {sampleDeliverable?:string}}) {
  const panelId = useId();
  const [open, setOpen] = useState<"scope"|"sample"|null>(null);
  const sample = listing.sampleDeliverable?.trim();
  const scope = listing.description?.trim();
  const timing = turnaround(scope);
  if (!sample && !scope && !listing.specialty) return null;
  return <div className="text-sm leading-6 [overflow-wrap:anywhere]">
    {listing.specialty && listing.specialty !== listing.name && <p className="font-medium">{listing.specialty}</p>}
    <div className="flex flex-wrap items-center gap-x-4 text-ae-primary">
      {scope && <button type="button" className="min-h-10 font-medium hover:underline"
        aria-expanded={open==="scope"} aria-controls={panelId} onClick={()=>setOpen(open==="scope" ? null : "scope")}>
        Review scope <span aria-hidden>{open==="scope" ? "↑" : "↓"}</span>
      </button>}
      {sample && <button type="button" className="min-h-10 font-medium hover:underline"
        aria-expanded={open==="sample"} aria-controls={panelId} onClick={()=>{
          if (open!=="sample") countStep("sample", listing.id);
          setOpen(open==="sample" ? null : "sample");
        }}>
        Seller sample <span aria-hidden>{open==="sample" ? "↑" : "↓"}</span>
      </button>}
      {timing && <span className="text-xs text-ae-text-muted">{timing} turnaround</span>}
    </div>
    <div id={panelId} hidden={!open}>
      {open && <div key={open} role="region" aria-label={open==="sample" ? "Seller sample" : "Listing scope"} tabIndex={0}
        className="mt-1 max-h-64 overflow-y-auto rounded-xl bg-[#f6f6ef] p-4 whitespace-pre-wrap text-[#183029] focus-visible:outline-ae-primary">
        {open==="sample" ? sample : scope}
      </div>}
    </div>
  </div>;
}

export function OrderNotes({listing, value, change, flow}: {
  listing: PurchasableListing;
  value: string;
  change: (text: string) => void;
  flow: GuestFlow;
}) {
  const help = orderGuidance(listing);
  const input = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<{text:string; start:number} | null>(null);
  // Select only the inserted example as soon as React commits its value.
  // A later animation frame can overwrite the buyer's own text selection.
  useLayoutEffect(() => {
    const range = selection.current;
    selection.current = null;
    if (range && input.current && value === range.text) {
      input.current.focus();
      input.current.setSelectionRange(range.start, value.length);
    }
  }, [value]);
  const addition = help?.example && !value.includes(help.example) ? [value.trimEnd(), help.example].filter(Boolean).join("\n\n") : "";
  const limit = flow === "buy" ? PURCHASE_NOTE_MAX : SCOPE_LIMIT;
  function update(text: string) {
    change(text);
    // Only a deliberate edit counts, never a prefilled search or a deep link.
    if (text.trim()) trackChannel("details");
  }
  return <div className="space-y-2">
    <label className="block space-y-2">
      <span className="flex justify-between gap-3 text-sm font-medium">
        {flow === "buy" ? "Instructions for the seller (optional)" : "What would you like the seller to do?"}
        <span className="text-xs font-normal tabular-nums text-ae-text-muted">{value.length}/{limit}</span>
      </span>
      <textarea ref={input} className="ax-input block min-h-28" maxLength={limit} value={value}
        onChange={e => update(e.target.value)} placeholder="Describe the result you need and any details the seller should know."/>
    </label>
    {help && <details className="text-sm">
      <summary className="cursor-pointer py-1 font-medium text-ae-primary">{help.example ? "See an example" : "What to include"} · {help.title}</summary>
      {help.example && <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3">
        <p className="leading-6">{help.example}</p>
        <p className="mt-2 text-xs leading-5 text-ae-text-muted">Edit the example to match your job. Check what the seller includes.</p>
        {addition && addition.length <= limit && <button type="button" className="mt-1 min-h-10 font-medium text-ae-primary hover:underline"
          onClick={event => {
            const details = event.currentTarget.closest("details");
            if (details) details.open = false;
            selection.current = {text:addition, start:addition.length - help.example!.length};
            update(addition);
          }}>{value.trim() ? "Append example to my instructions" : "Use this example"}</button>}
      </div>}
      <ul className="mt-2 list-disc space-y-1 pl-5 leading-5 text-ae-text-muted">
        {help.checks.map(check => <li key={check}>{check}</li>)}
      </ul>
    </details>}
    <p className="text-xs leading-5 text-ae-text-muted">Leave out passwords, payment details and private files.</p>
  </div>;
}

export function GuestContinue({id, flow, text}: {id: string; flow: GuestFlow; text: string}) {
  const navigate = useNavigate();
  const [blocked, setBlocked] = useState<string>();
  function proceed(page: string, discard = false) {
    if (!discard && !saveGuestDraft(id, flow, text)) {
      setBlocked(page);
      return;
    }
    const destination = guestDestination(id, flow, !!text && !discard);
    // Back from sign-in should reopen the form even when it began as a
    // button click on a profile. Only remember the route, never the draft.
    try {
      const entry = window.history.state;
      window.history.replaceState({...entry, usr: {fromCatalog: entry?.usr?.fromCatalog === true,
        guestReturn: destination}}, "");
    } catch { /* The return link still works. */ }
    navigate(page + "?redirect=" + encodeURIComponent(destination));
  }
  return <div className="space-y-3">
    <p className="text-sm leading-6 text-ae-text-muted">
      {flow === "buy" ? "Sign in to review and confirm. Nothing is ordered or charged when you sign in."
        : "Sign in to name your price and review the request. Nothing goes to the seller until you send it."}
      {!!text && " You can resume your draft in this tab for 30 minutes."}
    </p>
    {blocked && <div role="alert" className="text-sm leading-6 text-ae-amber">
      This browser couldn’t keep your draft. Copy it before you continue.
      <button type="button" onClick={() => proceed(blocked,true)} className="block underline">Continue without the draft</button>
    </div>}
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
      <button className="market-action grow" type="button" onClick={() => proceed("/sign-up")}>Create account →</button>
      <button className="min-h-11 text-sm font-semibold text-ae-primary hover:underline" type="button" onClick={() => proceed("/sign-in")}>Sign in</button>
    </div>
  </div>;
}
