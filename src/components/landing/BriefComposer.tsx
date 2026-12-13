import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { saveBriefTitle } from "../../lib/briefDraft";

export function BriefComposer() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const request = value.trim();

  return <div className="max-w-[36rem]">
    <form role="search" aria-label="Find services" className="exchange-search"
      onSubmit={event => {
        event.preventDefault();
        navigate("/buy", { state: { conciergeRequest: request } });
      }}>
      <svg aria-hidden viewBox="0 0 24 24" className="ml-3 size-5 shrink-0 text-ae-text-muted" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="10.5" cy="10.5" r="7.5"/><path strokeLinecap="round" d="m16 16 5 5"/>
      </svg>
      <input type="search" value={value} onChange={event => setValue(event.target.value)}
        aria-label="Describe the work you need done" placeholder="What do you need done?"
        maxLength={160} autoComplete="off"
        className="min-w-0 flex-1 px-3 py-3 text-base outline-none placeholder:text-ae-text-muted"/>
      <button className="flex min-h-12 items-center gap-3 rounded-[10px] bg-ae-primary px-4 text-sm font-semibold text-ae-primary-ink transition hover:bg-ae-primary-container sm:px-5">
        <span className="max-[480px]:sr-only">Find services</span>
        <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
      </button>
    </form>
    <div className="mt-4 flex min-h-9 flex-wrap items-center gap-2 text-[13px] text-ae-text-muted">
      {request ? <button type="button" className="font-medium text-ae-primary hover:underline" onClick={() =>
        navigate(saveBriefTitle(request) ? "/post-opportunity" : "/post-opportunity?title=" + encodeURIComponent(request))
      }>Use this request in a free brief →</button> : <>
        <span className="mr-1">Try</span>
        {["Market research", "Data cleanup", "Python scripts"].map(example =>
          <Link key={example} to="/buy" state={{ conciergeRequest: example }}
            className="rounded-full border border-white/10 bg-white/[0.025] px-3 py-1.5 transition hover:border-ae-primary/40 hover:text-ae-primary max-sm:px-2 max-sm:text-xs max-[380px]:last:hidden">{example}</Link>
        )}
      </>}
    </div>
  </div>;
}
