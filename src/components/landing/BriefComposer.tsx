import { useState } from "react";
import { Link } from "react-router-dom";
import type { ServiceSearch } from "../Concierge";

export function BriefComposer({onSearch}: {onSearch: (search: ServiceSearch) => void}) {
  const [value, setValue] = useState("");
  const [budget, setBudget] = useState("");
  return <div className="@container max-w-[38rem]">
    <form role="search" aria-label="Find services" className="exchange-search flex-wrap"
      onSubmit={event => {
        event.preventDefault();
        onSearch({query:value.trim(),budget});
      }}>
      <label className="flex min-w-0 flex-1 items-center @max-[34rem]:basis-full @max-[34rem]:border-b @max-[34rem]:border-white/10">
        <svg aria-hidden viewBox="0 0 24 24" className="ml-3 size-5 shrink-0 text-ae-text-muted" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="10.5" cy="10.5" r="7.5"/><path strokeLinecap="round" d="m16 16 5 5"/>
        </svg>
        <input type="search" value={value} onChange={event => setValue(event.target.value)}
          aria-label="Describe the work you need done" placeholder="Describe the work"
          maxLength={160} autoComplete="off"
          className="min-w-0 flex-1 px-3 py-3 text-base outline-none placeholder:text-ae-text-muted"/>
      </label>
      <label className="flex items-center gap-1 px-3 text-ae-text-muted focus-within:text-ae-primary @max-[34rem]:mt-2 @max-[34rem]:flex-1 @min-[34rem]:border-l @min-[34rem]:border-white/15">
        $<input aria-label="Maximum total in USD" type="number" min="0.01" step="0.01" max="99999999" inputMode="decimal"
          placeholder="Max total" value={budget} onChange={e=>setBudget(e.target.value)}
          className="w-24 bg-transparent py-1 text-base text-ae-text outline-none placeholder:text-ae-text-muted"/>
      </label>
      <button className="flex min-h-12 items-center gap-2 rounded-[10px] bg-ae-primary px-4 text-sm font-semibold text-ae-primary-ink transition hover:bg-ae-primary-container @max-[34rem]:mt-2">
        Find matches <span aria-hidden>→</span>
      </button>
    </form>
    <div className="mt-4 flex min-h-9 flex-wrap items-center gap-2 text-[13px] text-ae-text-muted">
      <span className="mr-1">Try</span>
      {["Competitor pricing","Clean a CSV","SEO audit"].map(example =>
        <button key={example} onClick={() => { setValue(example); onSearch({query:example, budget}); }}
          className="rounded-full border border-white/10 bg-white/[0.025] px-3 py-1.5 transition hover:border-ae-primary/40 hover:text-ae-primary @max-[34rem]:px-2 @max-[34rem]:text-xs max-[380px]:last:hidden">{example}</button>
      )}
    </div>
    <p className="mt-4 text-sm text-ae-text-muted">Prefer proposals? <Link className="text-ae-text underline decoration-white/35 underline-offset-4" to="/post-opportunity">Post a free public brief</Link></p>
  </div>;
}
