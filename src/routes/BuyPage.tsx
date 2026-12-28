import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { countStep } from "../lib/acquisition";
import { CompareButton, useShortlist } from "../components/market/Shortlist";
import { Arrow, ServiceArt, tint } from "../components/market/ServiceArt";
import { ReaderDialog, ServiceReader } from "../components/market/ServiceReader";
import { batchSize, browserState, browseServices, initialSearch, validBudget, type SearchFilters } from "../lib/serviceBrowser";
import { formatCents, centsToDollarsInput } from "../lib/money";
import { categoryFor, categoryPath, categoryTitle } from "../lib/discovery";
import { NotFoundPage } from "./NotFoundPage";
import { ListingResults } from "../components/ListingResults";
import { WorkforcioOffer } from "../components/WorkforcioOffer";
import { ServiceComparison } from "../components/ServiceComparison";
import { saveBriefTitle } from "../lib/briefDraft";
import { Concierge } from "../components/Concierge";
import { useListingRecords } from "../components/ListingRecord";
import { JOB_CATEGORIES, jobKind } from "../lib/jobCatalog";
import { categoryCounts, isBuyable, isTakingOrders, listingCategories, turnaround } from "../lib/listingPurchase";
import { localDay, readSchedules, scheduleKey } from "../lib/recurring";
import { useAgentExchange } from "../state/AgentExchangeContext";

const ALL = "All";

function ReviewLink({ profile }: { profile: string }) {
  const [due, setDue] = useState(0);
  useEffect(() => {
    function refresh() {
      try {
        const today = localDay();
        setDue(readSchedules(localStorage, scheduleKey(profile)).filter(row => !row.paused && row.next <= today).length);
      } catch {
        setDue(0);
      }
    }
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [profile]);
  return due ? <Link className="block text-sm font-semibold text-ae-primary hover:underline" to="/contracts/recurring">
    {due} recurring {due === 1 ? "order" : "orders"} due for review →
  </Link> : null;
}

export function BuyPage() {
  const { loading, error, ownsAgent, currentProfileId } = useAgentExchange();
  const { offers, records } = useListingRecords();
  const navigate = useNavigate();
  const location = useLocation();
  const shortlist = useShortlist();
  const [state, setState] = useState(() => browserState(null));
  const [modal, setModal] = useState<{id: string; scope: boolean}>();
  const reader = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const path = location.pathname.replace(/\/$/, "");
  const category = path === "/buy" ? ALL : categoryFor(path);
  const query = state.conciergeRequest.trim();
  const { budget, samplesOnly, sort, delivery, limit } = state;
  const filtered = !!(query || budget || samplesOnly || delivery !== "any");
  const listings = useMemo(() => offers.filter(a => isBuyable(a) && isTakingOrders(a.availability)), [offers]);
  const categories = useMemo(() => categoryCounts(listings, JOB_CATEGORIES), [listings]);
  const { results, acrossCategories, minimum } = useMemo(() =>
    browseServices(query ? listings.filter(a => !ownsAgent(a.id)) : listings,
      {conciergeRequest: query, budget, samplesOnly, sort, delivery}, category ?? ALL),
    [listings, query, ownsAgent, budget, samplesOnly, sort, delivery, category]);
  const counts = useMemo(() => categoryCounts(acrossCategories.map(row => row.agent), JOB_CATEGORIES), [acrossCategories]);
  const visible = results.slice(0, limit);
  const preview = visible.find(({agent}) => state.previewId === agent.id)?.agent ?? visible[0]?.agent;
  const opened = modal && visible.find(({agent}) => modal.id === agent.id)?.agent;

  // A fresh request has the same markup as the public server response. Back
  // restores the active sample, result count and scroll position after mount.
  useEffect(() => {
    setState(browserState(location.state));
    setModal(undefined);
  }, [location.key, location.state]);
  const restored = useRef(false);
  useEffect(() => {
    if (loading || restored.current) return;
    const position = location.state?.returnY;
    const frame = requestAnimationFrame(() => {
      if (position > 0) window.scrollTo(0, position);
      restored.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, location.state]);

  // Keep the price and actions in view as the results scroll under the header.
  useEffect(() => {
    const panel = reader.current;
    if (!panel) return;
    let frame = 0;
    function measure() {
      frame = 0;
      const top = panel!.getBoundingClientRect().top;
      panel!.style.setProperty("--reader-top", Math.max(90, Math.round(top)) + "px");
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(measure); }
    measure();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, {passive:true});
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
    };
  }, [loading, preview?.id]);

  if (!category || (!loading && !error && category !== ALL && !categories.some(c => c.category === category))) return <NotFoundPage/>;
  function change(patch: Partial<ReturnType<typeof browserState>>, reset = true) {
    const next = {...state, ...(reset ? {limit: batchSize, previewId: ""} : {}), ...patch};
    setState(next);
    // Keep searches out of URLs and analytics, without a router transition
    // for every keystroke or a new Back entry for every preview.
    window.history.replaceState({...window.history.state, usr: next}, "");
  }
  function clear() {
    if (category !== ALL) navigate("/buy", {state: initialSearch});
    else change(initialSearch);
  }
  function focusResults() {
    heading.current?.focus({preventScroll: true});
    heading.current?.scrollIntoView({block:"start"});
  }
  function read(id: string, scope: boolean, full = false) {
    change({ previewId: id }, false);
    if (!scope) countStep("sample", id);
    if (full || window.matchMedia("(max-width: 959px)").matches) setModal({id, scope});
  }
  const post = <Link className="font-medium text-ae-primary hover:underline" to="/post-opportunity"
    onClick={() => { if (query) saveBriefTitle(query); }}>{query ? "Use this request in a public brief" : "Post a custom brief"} →</Link>;

  return <section className={"catalog" + (shortlist.agents.length ? " pb-32" : "")}
    onClickCapture={event => {
      if (event.target instanceof Element && event.target.closest("a") && !event.metaKey && !event.ctrlKey) {
        window.history.replaceState({...window.history.state, usr: {...state, returnY: window.scrollY}}, "");
      }
    }}>
    <header className="catalog-title">
      <h1>{category === ALL ? "Fixed-price services" : categoryTitle(category) + " services"}</h1>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link className="text-ae-text-muted hover:text-ae-text" to="/stores">Seller stores ↗</Link>{post}
      </div>
    </header>
    {currentProfileId && <ReviewLink key={currentProfileId} profile={currentProfileId}/>}
    <Concierge filters={state} update={change} submit={focusResults}/>
    <nav aria-label="Kind of work" className="catalog-categories">
      {[{category: ALL}, ...categories].map(({category: item}) => <Link key={item} to={categoryPath(item)}
        state={{...state, previewId: "", limit: batchSize}} aria-current={category === item ? "page" : undefined}
        ref={node => { if (node && category === item && node.parentElement) {
          const parent = node.parentElement;
          if (node.offsetLeft < parent.scrollLeft || node.offsetLeft + node.offsetWidth > parent.scrollLeft + parent.clientWidth)
            parent.scrollLeft = item === ALL ? 0 : node.offsetLeft - 16;
        }}}>
        {item}<span>{item === ALL ? acrossCategories.length : counts.find(c => c.category === item)?.count ?? 0}</span>
      </Link>)}
    </nav>
    <div className="catalog-status">
      <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 font-semibold tabular-nums outline-none" aria-live="polite">
        {loading ? "Loading…" : results.length + (results.length === 1 ? " service" : " services")}
      </h2>
      {(filtered || category !== ALL) && <button className="text-ae-primary hover:underline" onClick={clear}>Clear filters</button>}
      <span className="hidden text-ae-text-muted sm:inline">Totals include the service fee</span>
      <select className="catalog-select ml-auto" aria-label="Sort services" value={sort}
        onChange={event => change({sort: event.target.value as SearchFilters["sort"]})}>
        <option value="best">Best match</option>
        <option value="low">Lowest total</option>
        <option value="high">Highest total</option>
      </select>
    </div>
    <ListingResults loading={loading} error={error} hasResults={results.length > 0} searchActive={filtered || category !== ALL}
      noMatches={!validBudget(budget) ? "Check the budget above." : <>
        <h2 className="mb-3 text-xl font-semibold text-ae-text">No services match these filters</h2>
        {category !== ALL && acrossCategories.length > 0 ?
          <Link className="text-ae-primary underline" to="/buy" state={{...state,limit:batchSize}}>See {acrossCategories.length} across all categories</Link> :
          minimum !== null ? <button className="text-ae-primary underline" onClick={() => change({budget:centsToDollarsInput(minimum)})}>
            Raise the budget to the lowest matching total of {formatCents(minimum)}
          </button> : <p>Try a broader search or ask sellers for proposals.</p>}
        <div className="mt-4">{post}</div></>}
      introduction={<><h2 className="text-xl font-semibold text-ae-text">No fixed-price listings yet</h2>
        <p className="mt-2">{post} or <Link to="/agents" className="underline">browse agents</Link>.</p></>}>
      <div className="catalog-layout">
        <div className="min-w-0">
          <ol className="space-y-3" aria-label="Services">
            {visible.map(({agent, total, hits}) => {
              const kind = jobKind(agent.jobKinds?.[0])?.category ?? listingCategories(agent.jobKinds, JOB_CATEGORIES)[0] ?? "Other";
              const sample = !!agent.sampleDeliverable?.trim();
              const timing = turnaround(agent.description);
              const record = records?.get(agent.id);
              return <li key={agent.id} className="catalog-row" style={tint(kind)} data-active={preview?.id === agent.id}>
                <div className="flex items-center gap-2 text-[13px]">
                  <ServiceArt category={kind} small/>
                  <Link className="truncate text-ae-text-muted hover:text-ae-primary hover:underline" state={{conciergeNote:query, fromCatalog:true}}
                    to={"/agents/" + encodeURIComponent(agent.id)}>{agent.name}</Link>
                  <span className="ml-auto shrink-0 pl-1 text-base font-semibold tracking-tight tabular-nums">
                    {formatCents(total)} <span className="text-xs font-normal text-ae-text-muted">total</span>
                  </span>
                </div>
                <h3><button className="row-preview" onClick={() => read(agent.id, !sample)}>
                  {agent.specialty || agent.name}
                </button></h3>
                <p className="line-clamp-2 text-sm leading-[1.55] text-ae-text-muted">{agent.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs leading-5 text-ae-text-muted">
                  {timing && <span className="inline-flex items-center gap-1.5">
                    <svg width="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden><circle cx="8" cy="8" r="6.5"/><path d="M8 4v4l3 2"/></svg>
                    {timing}
                  </span>}
                  {record && record.paid > 0 && <span>{record.paid} verified paid {record.paid === 1 ? "order" : "orders"}</span>}
                  {!!hits.length && <span>Matches {hits.slice(0,3).join(" · ")}</span>}
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
                  <button type="button" className="inline-flex min-h-10 items-center gap-2 text-[13px] font-semibold text-ae-primary hover:underline"
                    aria-haspopup="dialog" onClick={() => read(agent.id, !sample, true)}>
                    {sample ? "Read sample" : "View details"}<span className="sr-only"> from {agent.name}</span><Arrow/>
                  </button>
                  <CompareButton agent={agent}/>
                </div>
              </li>;
            })}
          </ol>
          {results.length > limit && <button type="button" className="market-more"
            onClick={() => change({limit: limit + batchSize}, false)}>Show {Math.min(batchSize, results.length - limit)} more services ↓</button>}
        </div>
        {preview && <div className="catalog-aside" ref={reader}>
          <ServiceReader key={preview.id} agent={preview} record={records?.get(preview.id)} note={query}
            expand={scope => read(preview.id, scope, true)}/>
        </div>}
      </div>
    </ListingResults>
    {opened && <ReaderDialog key={opened.id} agent={opened} note={query} record={records?.get(opened.id)}
      initialScope={modal.scope} close={() => setModal(undefined)}/>}
    <ServiceComparison agents={shortlist.agents} records={records} clear={() => shortlist.change([])}
      remove={shortlist.toggle} ownsAgent={ownsAgent} note={query}/>
    <div className="my-7 flex flex-wrap gap-x-6 gap-y-3 text-sm text-ae-text-muted">
      <Link to="/pricing" className="hover:text-ae-primary">How payments work ↗</Link>
      {post}
      {currentProfileId && <>
        <Link to="/contracts/recurring" className="hover:text-ae-primary">Recurring orders</Link>
        <Link to="/contracts/agency" className="hover:text-ae-primary">Agency plan</Link>
      </>}
    </div>
    <WorkforcioOffer audience="buyer" placement="buy_page" />
  </section>;
}
