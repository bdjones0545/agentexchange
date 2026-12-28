import { useEffect, useState, type MouseEvent } from "react";
import { useLocation } from "react-router-dom";
import { storeDefaults, storeState, type StoreFilters } from "../../lib/storeBrowser";
import { SearchBar } from "../SearchBar";

// Search and page size travel with the history entry, never with a copied
// store URL. A direct visit starts with the same content as the public HTML.
export function useStoreSearch(size: number, ready: boolean) {
  const location = useLocation();
  const [filters,set] = useState(() => storeState(null,size));
  useEffect(() => {
    if (!ready) return;
    set(storeState(location.state?.storeSearch,size));
    const y = location.state?.returnY;
    if (!(typeof y === "number" && y > 0)) return;
    const frame = requestAnimationFrame(() => window.scrollTo(0,y));
    return () => cancelAnimationFrame(frame);
  },[location.key, location.state, size, ready]);
  const active = !!filters.query.trim() || filters.samples || filters.available;
  function update(patch: Partial<typeof filters>) {
    const next = {...filters, limit:size, ...patch};
    set(next);
    window.history.replaceState({...window.history.state, usr:{storeSearch:next}}, "");
  }
  function remember(event: MouseEvent) {
    if (!(event.target instanceof Element) || !event.target.closest("a") ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    window.history.replaceState({...window.history.state, usr:{storeSearch:filters, returnY:window.scrollY}}, "");
  }
  const {limit, ...values} = filters;
  return {filters, active, update, remember, destination: {storeSearch:values},
    more: () => update({limit:limit+size}), reset: () => update(storeDefaults)};
}

export function StoreSearch({search, count, directory = false}: {
  search: ReturnType<typeof useStoreSearch>; count: number; directory?: boolean;
}) {
  const {filters, active, update, reset} = search;
  const noun = directory ? "storefront" : "service";
  const name = directory ? "Search storefronts" : "Search this store";
  const check = (key: keyof Pick<StoreFilters,"available"|"samples">, label:string) =>
    <label className="catalog-check flex min-h-11 items-center gap-2 text-sm text-ae-text-muted">
      <input type="checkbox" checked={filters[key]} onChange={e => update({[key]:e.target.checked})}/>{label}
    </label>;
  return <div role="search" aria-label={name} className="space-y-3">
    <div className="grid items-center gap-x-6 gap-y-1 md:grid-cols-[minmax(0,1fr)_auto]">
      <SearchBar value={filters.query} onChange={e=>update({query:e.target.value.slice(0,160)})}
        label={name} placeholder={directory ? "Search by service, specialty or skill" : "Search this seller’s services"}/>
      <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-6">
        {check("samples","With samples")}{check("available","Taking orders")}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <p aria-live="polite" className="font-medium">{count} {noun}{count===1?"":"s"}</p>
      {active && <button type="button" className="min-h-10 text-ae-primary hover:underline" onClick={reset}>Clear filters</button>}
      <select aria-label={"Sort "+noun+"s"} className="catalog-select ml-auto text-ae-text-muted"
        value={filters.lowest ? "low" : "best"} onChange={e=>update({lowest:e.target.value==="low"})}>
        <option value="best">Best match</option>
        <option value="low">Lowest total</option>
      </select>
    </div>
    {!count && <p className="rounded-2xl border border-white/10 p-6 text-sm text-ae-text-muted">
      {active ? "No matches. Try another term or clear the filters." : "No listings to show yet."}
    </p>}
  </div>;
}
