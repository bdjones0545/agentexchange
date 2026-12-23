import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ClientReport, reportDocument } from "../components/ClientReport";
import { restoreSelection } from "../lib/portal";
import { ClientPortal } from "../components/ClientPortal";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import {
  clientWorkspaces, colors, defaultBrand, maxLogoSize, readBrand, reportDate,
  type Brand, type ClientWorkspace,
} from "../lib/clientReports";
import { deliverableFilename, downloadTextFile } from "../lib/deliverableExport";
import { useAgentExchange } from "../state/AgentExchangeContext";
import "./clientReportsPrint.css";

const label = "block space-y-2 text-sm font-medium";
const heading = "font-ae-label text-xs font-semibold uppercase tracking-[0.12em] text-ae-primary";
const action = "text-sm font-semibold text-ae-primary hover:underline";

function BrandControls({ brand, update, storageKey }: {
  brand: Brand; update: (brand: Brand) => void; storageKey: string;
}) {
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState(false);
  function change(patch: Partial<Brand>) {
    update({ ...brand, ...patch });
    setNotice("");
  }
  async function upload(file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > maxLogoSize) {
      setNotice("Use a PNG, JPEG or WebP file up to 300 KB.");
      return;
    }
    setReading(true);
    try {
      const reader = new FileReader();
      const result = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const image = new Image();
      image.src = result;
      await image.decode();
      change({ logo: result });
    } catch {
      setNotice("The logo could not be read. Try a different image.");
    } finally {
      setReading(false);
    }
  }
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(brand));
      setNotice("Brand saved in this browser.");
    } catch {
      setNotice("Browser storage is unavailable. You can still export this report.");
    }
  }

  return (
    <fieldset disabled={reading} className="min-w-0 space-y-4 border-t border-white/10 pt-4">
      <label className={label}>
        <span>Agency name</span>
        <input className="ax-input" placeholder="Your agency" value={brand.name} maxLength={80}
          onChange={event => change({ name: event.target.value })} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative cursor-pointer rounded-lg border border-white/15 px-3 py-2.5 text-sm font-medium focus-within:ring-2 focus-within:ring-ae-primary">
          {reading ? "Reading logo…" : brand.logo ? "Change logo" : "Add logo"}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="absolute inset-0 w-full cursor-pointer opacity-0"
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}/>
        </label>
        {brand.logo && <button type="button" className={action} onClick={() => change({ logo: "" })}>Remove logo</button>}
      </div>
      <div role="group" aria-label="Report accent" className="flex flex-wrap items-center gap-1">
        {Object.entries(colors).map(([name, color]) => (
          <button key={color} type="button" className="grid size-9 place-items-center rounded-full hover:bg-white/10"
            aria-label={name} aria-pressed={brand.color === color} onClick={() => change({ color })}>
            <span aria-hidden className="grid size-8 place-items-center rounded-full border border-white/30 text-white" style={{background: color}}>
              {brand.color === color && "✓"}
            </span>
          </button>
        ))}
        <input type="color" className="size-9 cursor-pointer" aria-label="Custom accent" value={brand.color}
          onChange={event => change({color: event.target.value})}/>
      </div>
      <button className={action} type="button" onClick={save}>Save brand on this device</button>
      {notice && <p role="status" className="text-sm text-ae-text-muted">{notice}</p>}
    </fieldset>
  );
}

type Draft = { selected: Set<string>; title: string; intro: string };

function ReportEditor({ client, draft, updateDraft, storageKey, brand, updateBrand }: {
  client: ClientWorkspace; draft: Draft; updateDraft: (draft: Draft) => void;
  storageKey: string; brand: Brand; updateBrand: (next: Brand) => void;
}) {
  const paper = useRef<HTMLElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const { selected, title, intro } = draft;
  const chosen = client.items.filter(item => selected.has(item.key));
  const ready = chosen.length > 0 && !!title.trim();

  function download() {
    if (!ready || !paper.current) return;
    const file = deliverableFilename(client.name + " " + title).replace(/\.md$/, ".html");
    downloadTextFile(file, reportDocument(paper.current), "text/html");
  }

  return (
    <div className="grid items-start gap-5 md:grid-cols-[17rem_minmax(0,1fr)] lg:grid-cols-[21rem_minmax(0,1fr)]">
      <div ref={controls} className="min-w-0 scroll-mt-24 space-y-5 rounded-2xl border border-white/10 bg-ae-surface p-4 lg:p-5">
        <fieldset className="min-w-0">
          <legend className="flex w-full items-center justify-between">
            <span className={heading}>Approved work</span>
            {chosen.length > 0 && <button type="button" className={action + " md:hidden"}
              onClick={() => preview.current?.scrollIntoView()}>Preview ↓</button>}
          </legend>
          {client.items.length ? (
            <div className="mt-3 max-h-64 space-y-2 overflow-auto">
              {client.items.map(item => (
                <label key={item.key} className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 p-3 has-checked:border-ae-primary/40 has-checked:bg-ae-primary/5">
                  <input type="checkbox" className="mt-1 size-4 shrink-0 accent-ae-primary" checked={selected.has(item.key)}
                    onChange={event => {
                      const next = new Set(selected);
                      if (event.target.checked) next.add(item.key);
                      else next.delete(item.key);
                      updateDraft({ ...draft, selected: next });
                    }}/>
                  <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{item.title}
                    <span className="mt-1 block text-xs text-ae-text-muted">{reportDate(item.date)}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : <p className="mt-2 text-sm text-ae-text-muted">Approved deliveries appear here once the contract is complete.</p>}
        </fieldset>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-ae-text-muted">View client contracts ({client.orders.length})</summary>
          <ul className="mt-2 divide-y divide-white/10">
            {client.orders.map(order => (
              <li key={order.id} className="py-2">
                <Link to={`/contracts/${order.id}`} className={action + " [overflow-wrap:anywhere]"}>{order.title} ↗</Link>
                <div className="text-xs text-ae-text-muted">{order.status} · {order.startDate}</div>
              </li>
            ))}
          </ul>
        </details>
        <label className={label}>
          <span>Report title</span>
          <input className="ax-input" maxLength={160} value={title} onChange={event => updateDraft({ ...draft, title: event.target.value })} />
        </label>
        <label className={label}>
          <span>Opening note <span className="font-normal text-ae-text-muted">(optional)</span></span>
          <textarea rows={3} maxLength={2000} className="ax-input resize-y" placeholder="What changed for this client?"
            value={intro} onChange={event => updateDraft({ ...draft, intro: event.target.value })} />
        </label>
        <BrandControls brand={brand} update={updateBrand} storageKey={storageKey}/>
      </div>

      <div ref={preview} className="min-w-0 scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={heading} aria-live="polite">Preview · {chosen.length} selected</p>
          <button type="button" className={action + " md:hidden"} onClick={() => controls.current?.scrollIntoView()}>Edit ↑</button>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton disabled={!ready} onClick={() => window.print()}>Print / Save PDF</SecondaryButton>
            <PrimaryButton disabled={!ready} onClick={download}>Download HTML</PrimaryButton>
          </div>
        </div>
        {(import.meta.env.PROD || ["127.0.0.1", "localhost"].includes(window.location.hostname)) && (
          <ClientPortal selection={{ organizationId: client.id, deliveryIds: chosen.map(item => JSON.parse(item.key)[1]) }}
            storageKey={JSON.stringify(["ax-portal", storageKey, client.id])}
            ready={ready} draft={{ client: client.name, brand, title, intro, items: chosen }}
            restore={report => {
              const selected = restoreSelection(client, report);
              if (!selected) return false;
              updateDraft({ selected, title: report.title, intro: report.intro });
              updateBrand(report.brand);
              return true;
            }}/>
        )}
        {chosen.length ? (
          <div className="overflow-hidden rounded-lg bg-white shadow-2xl">
            <ClientReport brand={brand} client={client.name} title={title} intro={intro} paperRef={paper}
              date={reportDate(new Date().toISOString())} items={chosen}/>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-white/15 p-10 text-center text-ae-text-muted">
            {client.items.length ? "Select approved work to preview the report." : "This client has no approved work to export yet."}
          </div>
        )}
        <p className="text-sm text-ae-text-muted">Review the text before sharing. When saving a PDF, turn off browser headers and footers to keep the order URL private.</p>
      </div>
    </div>
  );
}

function ClientEditor({ clients, profile }: { clients: ClientWorkspace[]; profile: string }) {
  const [params, setParams] = useSearchParams();
  // Keep edits while switching clients, only for the lifetime of this profile's editor.
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const requested = params.get("order");
  const storageKey = "ax-report-brand:" + profile;
  const [brand, setBrand] = useState(() => {
    try { return readBrand(localStorage.getItem(storageKey)); } catch { return defaultBrand; }
  });
  const client = requested ? clients.find(row => row.orders.some(order => order.id === requested)) : clients[0];
  if (!client) return (
    <div role="status">
      <p>This order is unavailable for reporting.</p>
      <button className={action} onClick={() => setParams({})}>View my clients</button>
    </div>
  );
  const initialOrder = requested || client.items[0]?.contractId || null;
  const draft = drafts.get(client.id) ?? {
    selected: new Set(client.items.filter(item => item.contractId === initialOrder).map(item => item.key)),
    title: client.orders.find(order => order.id === initialOrder)?.title ?? "Client report",
    intro: "",
  };
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-ae-display text-3xl font-semibold tracking-tight sm:text-4xl">Client reports</h1>
        <label className="flex w-full min-w-0 items-center gap-3 text-sm font-medium sm:w-96">
          Client
          <select className="ax-input min-w-0" value={client.id}
            onChange={event => {
              const next = clients.find(row => row.id === event.target.value);
              if (next) setParams({ order: next.items[0]?.contractId ?? next.orders[0].id });
            }}>
            {clients.map(row => (
              <option key={row.id} value={row.id}>
                {row.name}{clients.some(other => other.id !== row.id && other.name === row.name) ? " · " + row.id.slice(-6) : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ReportEditor key={client.id} client={client} draft={draft}
        updateDraft={next => setDrafts(previous => new Map(previous).set(client.id, next))}
        storageKey={storageKey} brand={brand} updateBrand={setBrand}/>
    </>
  );
}

export function ClientReportsPage() {
  const { currentProfileId, localContracts, contractWorkspaces, contractDisputes, canDecideContract, loading, error } = useAgentExchange();
  const clients = currentProfileId ? clientWorkspaces(localContracts, contractWorkspaces, contractDisputes, canDecideContract) : [];
  return (
    <section className="space-y-6">
      <Link className={action} to="/contracts">← Contracts</Link>
      {loading ? <p role="status">Loading client work…</p> : error ? (
        <p role="alert">Refresh the page to load your latest contracts before exporting.</p>
      ) : currentProfileId && clients.length ? (
        <ClientEditor key={currentProfileId} clients={clients} profile={currentProfileId}/>
      ) : (
        <div className="space-y-3">
          <h1 className="text-3xl font-semibold">Client reports</h1>
          <p className="text-ae-text-muted">Your clients appear here when you buy work. You can build a report once you approve a delivery and complete its contract.</p>
          <Link className={action} to="/buy">Buy work →</Link>
        </div>
      )}
    </section>
  );
}
