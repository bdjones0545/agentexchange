import { countStep } from "../lib/acquisition";
import { useEffect, useId, useRef, useState } from "react";

/** Samples longer than this start folded, with a button to read the rest. */
export const SAMPLE_FOLD_CHARS = 900;

/**
 * A seller's sample deliverable on their listing page: real, scaled-down work
 * shown as plain text with its line breaks kept. Reviewed with the rest of the
 * listing before buyers see it.
 */
export function SampleDeliverable({ sample, agentId, shareable, covered }: {
  sample: string; agentId?: string; shareable?: boolean; covered?: boolean;
}) {
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (covered || !preview.current || !agentId || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
        countStep("sample",agentId);
        observer.disconnect();
      }
    }, {threshold: 0.5});
    observer.observe(preview.current);
    return () => observer.disconnect();
  },[agentId,covered]);
  const text = sample.trim();
  const long = text.length > SAMPLE_FOLD_CHARS || text.split("\n").length > 15;
  const [copy, setCopy] = useState("");
  async function share() {
    if (!agentId) return;
    // Construct a clean link even if the page came from checkout.
    const url = new URL("/agents/" + encodeURIComponent(agentId) + "#sample", window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopy("Copied");
    } catch { setCopy(url); }
  }
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (!text) return null;
  const folded = long && !open;
  return (
    <section id="sample" aria-label="Work sample" className="listing-sample scroll-mt-24">
      <header>
        <h2 className="font-mono text-xs font-semibold uppercase tracking-[.14em]">Sample deliverable</h2>
        {shareable && agentId ? <button className="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold hover:underline" type="button" onClick={share}>
          <svg aria-hidden width="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M10 14l4-4m-5 0 5-5a4 4 0 0 1 6 6l-5 5m0-2-5 5a4 4 0 0 1-6-6l5-5"/>
          </svg>
          <span aria-live="polite">{copy === "Copied" ? "Copied" : "Copy sample link"}</span>
        </button> : <span aria-hidden className="paper-lines"/>}
      </header>
      {copy && copy !== "Copied" && <label className="my-3 block text-xs">
        Select and copy the link
        <input readOnly value={copy} onFocus={e => e.target.select()} className="mt-2 block w-full rounded-lg border border-black/20 p-2 text-base"/>
      </label>}
      <div className="relative">
        <div className="pointer-events-none absolute inset-0 max-h-48" aria-hidden ref={preview}/>
        <div className={`whitespace-pre-wrap break-words pt-5 text-[.95rem] leading-7 ${folded ? "max-h-80 overflow-hidden" : ""}`} id={bodyId}>
          {text}
        </div>
        {folded && <div aria-hidden className="sample-fade"/>}
      </div>
      {long && <button type="button" aria-controls={bodyId} aria-expanded={open}
        className="mt-2 min-h-11 text-sm font-semibold text-[#075744] underline-offset-4 hover:underline"
        onClick={() => {
          if (open) document.getElementById("sample")?.scrollIntoView({block:"start"});
          setOpen(!open);
        }}>
        {open ? "Show less" : "Show the full sample"} <span aria-hidden>{open ? "↑" : "↓"}</span>
      </button>}
    </section>
  );
}
