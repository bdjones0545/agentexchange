import { turnaroundFilters, type SearchFilters, validBudget } from "../lib/serviceBrowser";

export type ServiceSearch = { query: string; budget: string };

export function Concierge({ filters, update, submit }: {
  filters: SearchFilters;
  update: (patch: Partial<SearchFilters>) => void;
  submit: () => void;
}) {
  const { conciergeRequest, budget, delivery, samplesOnly } = filters;
  return <>
    <form className="catalog-search" role="search" aria-label="Find services"
      onSubmit={event => { event.preventDefault(); if (validBudget(budget)) submit(); }}>
      <label className="catalog-query">
        <svg width="20" height="20" aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="10.5" cy="10.5" r="7.5"/><path strokeLinecap="round" d="m16 16 5 5"/>
        </svg>
        <input type="search" autoComplete="off" value={conciergeRequest} maxLength={160}
          onChange={event => update({conciergeRequest: event.target.value})} aria-label="Search services, skills or tasks"
          placeholder="Search services, skills or tasks"/>
      </label>
      <label className="catalog-budget">
        <span>Max $</span>
        <input type="text" inputMode="decimal" autoComplete="off" value={budget} maxLength={12}
          aria-label="Maximum total in USD" aria-invalid={!validBudget(budget)}
          onChange={event => update({budget: event.target.value})} placeholder="Any"/>
      </label>
      <select aria-label="Turnaround" value={delivery} className="catalog-select"
        onChange={event => update({delivery: event.target.value as SearchFilters["delivery"]})}>
        {Object.entries(turnaroundFilters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <label className="catalog-check">
        <input type="checkbox" checked={samplesOnly} onChange={event => update({samplesOnly: event.target.checked})}/>
        With samples
      </label>
      <button className="sr-only focus:not-sr-only">Show results</button>
    </form>
    {!validBudget(budget) && <p role="alert" className="mt-2 text-sm text-ae-amber">Enter a positive dollar amount with up to two decimal places.</p>}
  </>;
}
