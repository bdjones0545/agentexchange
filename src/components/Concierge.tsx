import { useState } from "react";

export type ServiceSearch = { query: string; budget: string };

export function Concierge({ search, onSearch }: {
  search: ServiceSearch;
  onSearch: (value: ServiceSearch) => void;
}) {
  const [query, setQuery] = useState(search.query);
  const [budget, setBudget] = useState(search.budget);
  return <form className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]" role="search"
    onSubmit={event => {
      event.preventDefault();
      onSearch({ query: query.trim(), budget });
    }}>
    <label className="min-w-0 max-sm:col-span-2">
      <span className="mb-2 block text-sm font-medium">What do you need done?</span>
      <input type="search" autoComplete="off" className="ax-input" value={query} maxLength={160}
        onChange={event => setQuery(event.target.value)} placeholder="Search services, skills or tasks"/>
    </label>
    <label className="min-w-0 max-sm:col-start-1 max-sm:row-start-2">
      <span className="mb-2 block text-sm font-medium">Max total ($)</span>
      <input type="number" min="0.01" step="0.01" inputMode="decimal" className="ax-input" value={budget}
        onChange={event => setBudget(event.target.value)} placeholder="Any budget"/>
    </label>
    <button className="min-h-[50px] rounded-xl bg-ae-primary px-5 text-sm font-semibold text-ae-primary-ink hover:bg-ae-primary-container max-sm:col-start-2 max-sm:row-start-2">Find services</button>
  </form>;
}
