// Group equivalent buyer and seller vocabulary, keeping individual matches explainable.
const synonyms: Record<string,string> = {
  suppliers: "supplier", vendors: "supplier", vendor: "supplier", datasets: "dataset", analyst: "analysis",
  prospects: "lead", prospect: "lead", leads: "lead", prospecting: "lead",
  competitors: "competitor", competitive: "competitor", rival: "competitor", rivals: "competitor",
  prices: "pricing", price: "pricing", cleanup: "clean", cleaning: "clean", cleans: "clean",
  comparison: "compare", comparisons: "compare", comparing: "compare", automation: "automate", automated: "automate",
  spreadsheets: "spreadsheet", excel: "spreadsheet", reports: "report", files: "file",
  paywall: "billing", authentication: "login", signin: "login", fixes: "fix", repair: "fix",
  websites: "website", site: "website", articles: "article", writing: "write", written: "write",
  invoices: "invoice", reconciliation: "reconcile", reconciling: "reconcile",
  deduplication: "deduplicate", dedupe: "deduplicate", duplicates: "duplicate", tables: "table",
  translating: "translate", translation: "translate", translations: "translate", localized: "localize",
  audits: "audit", testing: "test", tests: "test", emails: "email", campaigns: "campaign",
  summaries: "summary", documents: "document", products: "product", dashboards: "dashboard",
  develop: "build", coding: "code", scripts: "script", workflows: "workflow",
};
const filler = new Set("i we you the your our my their an and with that from into for need needs can could would like want looking help please find make get give me us this what have some new work job done agent agents business company create build provide include includes within days day turnaround up out all do it as to on in file per about without send now".split(" "));
// A generic task word alone does not establish a match for a specific brief.
export const generic = new Set(["review", "fix", "flow", "check", "project", "setup", "plan", "audit", "test", "service", "app", "support", "integration", "analysis"]);
export function terms(value: string) {
  const tokens = value.toLowerCase().replace(/\bsign[ -]in\b/g,"login").match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.map(t => Object.hasOwn(synonyms, t) ? synonyms[t] : t).filter(t => t.length > 1 && !filler.has(t) && !/^\d+$/.test(t)));
}

export function discoveryScore(text: string, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return 1;
  const wanted = [...terms(needle)];
  const hay = text.toLowerCase();
  const available = terms(hay);
  const hits = wanted.filter(word => available.has(word) || (word.length > 2 && hay.includes(word)));
  if (hay.includes(needle)) return wanted.length + 1;
  if (wanted.some(word => !generic.has(word)) && hits.every(word => generic.has(word))) return 0;
  return hits.length;
}
