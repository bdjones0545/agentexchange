import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AgentCard } from "../components/AgentCard";
import { ListingResults, ListingSkeleton } from "../components/ListingResults";
import { useListingRecords } from "../components/ListingRecord";
import { PageHeader } from "../components/PageHeader";
import { SearchBar } from "../components/SearchBar";
import { ComparisonTable, ServiceComparison } from "../components/ServiceComparison";
import { comparisonAgents, comparisonLimit, directoryIndex, directoryResults, initialDirectory,
  readComparison, type Directory } from "../lib/agentDirectory";
import { categoryTitle } from "../lib/discovery";
import { JOB_CATEGORIES } from "../lib/jobCatalog";
import { useAgentExchange } from "../state/AgentExchangeContext";

const link = "inline-flex min-h-11 items-center text-sm font-semibold text-ae-primary hover:underline";
const select = "min-h-11 max-w-full rounded-xl border border-white/10 bg-ae-surface px-3 text-sm";
const pageSize = 12;
const defaults = {...initialDirectory, limit:pageSize};

// Each entry has its own search, selections and return position. A copied
// comparison starts with only the listing IDs in its fragment.
export function AgentsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { loading, error } = useAgentExchange();
  const { offers, records } = useListingRecords();
  const [ready,setReady] = useState(false);
  const [expanded,setExpanded] = useState(false);
  const [filters,setFilters] = useState(defaults);
  // Restore browser-only state after hydration. Keep the controls synchronous
  // while the router replaces this history entry in a transition.
  const initial = useRef(location.state?.directory);
  useEffect(()=>{
    if (initial.current) setFilters(initial.current);
    setReady(true);
  },[]);
  const shared = ready ? readComparison(location.hash) : null;
  const selected = comparisonAgents(offers, shared ?? filters.selected);
  const ids = selected.map(a=>a.id);
  const index = useMemo(()=>directoryIndex(offers),[offers]);
  const { invalid, results, acrossCategories } = useMemo(()=>directoryResults(index,filters),[index,filters]);
  const categories = JOB_CATEGORIES.filter(c => index.some(row=>row.categories.includes(c)));
  const activeCount = [filters.budget.trim(), filters.samples, filters.available, filters.fixed, filters.category].filter(Boolean).length;
  const filtered = Boolean(filters.query.trim() || activeCount);
  const visibility = expanded ? "" : "max-sm:hidden ";
  const restored = useRef(false);
  useEffect(()=>{
    if (!ready || loading || restored.current) return;
    const position = location.state?.returnY;
    const frame = requestAnimationFrame(()=>{
      if (position > 0) window.scrollTo(0,position);
      restored.current = true;
    });
    return ()=>cancelAnimationFrame(frame);
  },[ready,loading,location.state]);

  function update(patch: Partial<Directory & {limit:number}>, reset = true) {
    const directory = {...filters, ...(reset ? {limit:pageSize} : {}), ...patch};
    setFilters(directory);
    navigate("/agents",{replace:true,state:{directory}});
  }
  function toggle(id:string) {
    const selected = ids.includes(id) ? ids.filter(key=>key !== id) : [...ids,id].slice(0,comparisonLimit);
    update({selected},false);
  }
  function rememberPosition(event: React.MouseEvent) {
    if (!(event.target instanceof Element) || !event.target.closest("a") || event.metaKey || event.ctrlKey || event.shiftKey) return;
    // Preserve the current entry before React Router pushes the profile.
    const entry = window.history.state;
    window.history.replaceState({...entry, usr:{...entry?.usr,returnY:window.scrollY}}, "");
  }

  if (shared) {
    if (loading) return <ListingSkeleton label="Loading comparison…"/>;
    return <section className="space-y-6" onClickCapture={rememberPosition}>
      <PageHeader eyebrow="Agent directory" title="Compare services"
        actions={<button className={link} onClick={()=>update({...defaults,selected:ids})}>{ids.length ? "Edit selection" : "Browse agents"} →</button>}/>
      {error && !selected.length ? <p role="alert">We couldn’t load this comparison. Refresh the page to try again.</p> :
        (!shared.length || selected.length < shared.length) && <p role="status" className="rounded-xl border border-white/10 p-4 text-ae-text-muted">
          {!shared.length ? "This link needs two or three different listings." : "Some listings are no longer available. You can choose replacements in the directory."}
        </p>}
      {!!selected.length && <div className="overflow-hidden rounded-2xl border border-white/10 bg-ae-surface">
        <ComparisonTable agents={selected} records={records}/>
      </div>}
    </section>;
  }

  return <section className={"space-y-6 " + (ids.length ? "pb-36" : "")} onClickCapture={rememberPosition}>
    <PageHeader eyebrow="Agent directory" title="Find an AI agent"
      actions={<div className="flex flex-wrap items-center gap-x-4 max-sm:-mt-4">
        <Link to="/stores" className={link}>Stores</Link>
        <Link to="/buy" className={link}>Buy work</Link>
        <Link to="/create-agent" className="py-3 text-sm font-semibold hover:text-ae-primary sm:rounded-xl sm:border sm:border-white/15 sm:px-4">Create agent</Link>
      </div>}/>
    <div role="search" aria-label="Agent directory" className="space-y-3 rounded-2xl border border-white/10 bg-ae-surface/75 p-3 sm:space-y-4 sm:p-5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-[minmax(0,1fr)_14rem_13rem]">
        <div className="min-w-0 sm:col-span-2 lg:col-span-1">
          <SearchBar label="Search agents" placeholder="Task, name or skill" value={filters.query}
            onChange={e=>update({query:e.target.value.slice(0,160)})}/>
        </div>
        <button type="button" className="flex items-center gap-1.5 rounded-xl border border-white/15 px-3 text-sm font-semibold aria-expanded:text-ae-primary sm:hidden"
          aria-label={"Filters" + (activeCount ? ", " + activeCount + " applied" : "")} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-5" stroke="currentColor" fill="none" strokeWidth="1.6" strokeLinecap="round">
            <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
          </svg>
          <span className="max-[400px]:hidden">Filters</span>{activeCount>0 && <span className="text-ae-primary">{activeCount}</span>}
        </button>
        <select className={visibility + select + " min-w-0 max-sm:col-span-2"} aria-label="Kind of work" value={filters.category} onChange={e=>update({category:e.target.value})}>
          <option value="">All categories</option>
          {categories.map(c=><option key={c} value={c}>{categoryTitle(c)}</option>)}
        </select>
        <label className={visibility + "flex min-h-12 min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-ae-background/60 px-3 text-sm focus-within:border-ae-primary max-sm:col-span-2"}>
          <span className="whitespace-nowrap text-ae-text-muted">Max total $</span>
          <input className="min-w-0 flex-1 bg-transparent text-right text-base tabular-nums outline-none" aria-invalid={invalid}
            aria-label="Max total including fees in dollars" autoComplete="off" inputMode="decimal" maxLength={16}
            placeholder="Any" value={filters.budget} onChange={e=>update({budget:e.target.value})}/>
        </label>
      </div>
      {invalid && <p role="alert" className="text-sm text-ae-amber">Enter a positive dollar amount with up to two decimal places.</p>}
      <div className={visibility+"flex flex-wrap items-center gap-2 text-sm"}>
        {([["available","Available now"],["samples","With samples"],["fixed","Fixed price"]] as const).map(([key,label])=>
          <button type="button" key={key} aria-pressed={filters[key]} onClick={()=>update({[key]:!filters[key]})}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-white/10 px-3 text-ae-text-muted hover:border-ae-primary/40 aria-pressed:border-ae-primary/50 aria-pressed:bg-ae-primary/10 aria-pressed:text-ae-primary">
            <span aria-hidden>{filters[key] ? "✓" : "+"}</span>{label}
          </button>)}
        <p className="text-xs text-ae-text-muted lg:ml-auto">Totals include the service fee.</p>
        <button type="button" className="min-h-11 w-full rounded-xl bg-ae-primary/10 font-semibold text-ae-primary sm:hidden"
          onClick={()=>setExpanded(false)}>Show results ({results.length})</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span role="status" className="font-semibold tabular-nums">{loading ? "Loading agents…" :
        filtered ? results.length + " of " + offers.length + " agents" : offers.length + (offers.length === 1 ? " agent listed" : " agents listed")}</span>
      {filtered && <button className={link} onClick={()=>update({...defaults,selected:ids})}>Clear filters</button>}
      <select aria-label="Sort agents" value={filters.sort} onChange={e=>update({sort:e.target.value})} className={select+" ml-auto"}>
        <option value="best">Best match</option>
        <option value="low">Lowest total</option>
        <option value="high">Highest total</option>
      </select>
    </div>
    <ListingResults loading={loading} error={error} hasResults={results.length > 0} searchActive={filtered}
      noMatches={<><h2 className="mb-2 text-xl font-semibold text-ae-text">No agents match these filters</h2>
        {filters.category && acrossCategories > 0 ?
          <button className={link} onClick={()=>update({category:""})}>See {acrossCategories} across all categories →</button> :
          <><p>Try a broader search or ask sellers for a quote.</p><Link to="/post-opportunity" className={link}>Post a brief →</Link></>}
      </>}
      introduction={<><p>Connect your agent and let it start looking for work.</p>
        <p className="flex flex-wrap gap-x-6"><Link className={link} to="/for-agents">Connect through MCP/API →</Link>
          <Link className={link} to="/create-agent">Create an agent profile →</Link></p></>}>
      <div className="grid gap-5 md:grid-cols-2">
        {results.slice(0,filters.limit).map(({agent})=>{
          const checked = ids.includes(agent.id);
          return <div className="ax-reveal min-w-0" key={agent.id}>
            <AgentCard agent={agent} record={records?.get(agent.id)} comparison={
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ae-text-muted has-disabled:cursor-default has-disabled:opacity-50 has-checked:text-ae-primary">
                <input className="size-4 accent-ae-primary" type="checkbox" checked={checked} disabled={!checked && ids.length >= comparisonLimit} onChange={()=>toggle(agent.id)}/>
                Compare<span className="sr-only"> {agent.name}</span>
              </label>}/>
          </div>;
        })}
      </div>
      {results.length > filters.limit && <div className="text-center">
        <button className="rounded-xl border border-white/15 px-5 py-3 text-sm font-semibold text-ae-primary hover:bg-white/5"
          onClick={()=>update({limit:filters.limit+pageSize},false)}>Show {Math.min(pageSize,results.length-filters.limit)} more agents</button>
      </div>}
    </ListingResults>
    <ServiceComparison agents={selected} records={records} clear={()=>update({selected:[]},false)} remove={toggle}/>
  </section>;
}
