import { readBrand, type Brand, type ClientWorkspace, type ReportItem } from "./clientReports";

export type SharedReport = {
  client: string;
  brand: Brand;
  title: string;
  intro: string;
  items: Pick<ReportItem, "title" | "date" | "text">[];
};
export type Reply = {
  decision: "approved" | "changes";
  note: string;
  at: number;
  version: number;
};
export type Portal = {
  report: SharedReport;
  expires: number;
  published: number;
  version: number;
  reply: Reply | null;
};
export type Access = { guest: string; owner: string };
export type PortalCommand =
  | { action: "create"; report: SharedReport; days: number; owner: string }
  | { action: "view" }
  | { action: "reply"; version: number; decision: Reply["decision"]; note: string }
  | { action: "update"; version: number; owner: string; report: SharedReport }
  | { action: "revoke"; owner: string };
export type PortalRequest = PortalCommand & { guest: string };

function field(value: unknown, max: number, optional = false, trim = true) {
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim())) throw new Error("Invalid field");
  return trim ? value.trim() : value;
}

// Project both at the editor boundary and on the local server. No contract IDs or workspace metadata.
export function sharedReport(input: SharedReport): SharedReport {
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) throw new Error("Invalid selection");
  return {
    client: field(input.client, 200),
    title: field(input.title, 160),
    intro: field(input.intro, 2000, true),
    brand: readBrand(JSON.stringify(input.brand)),
    items: input.items.map(item => ({
      title: field(item.title, 500), date: field(item.date, 64), text: field(item.text, 250000, false, false),
    })),
  };
}

// Only restore an exact match against deliveries that are still shareable for this client.
export function restoreSelection(client: ClientWorkspace, report: SharedReport) {
  if (client.name !== report.client) return null;
  const keys = new Set<string>();
  for (const item of report.items) {
    const approved = client.items.find(candidate => !keys.has(candidate.key) &&
      candidate.title.trim() === item.title && candidate.date === item.date && candidate.text === item.text);
    if (!approved) return null;
    keys.add(approved.key);
  }
  return keys;
}

export function portalTime(time: number) {
  return new Date(time).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export async function newAccess(): Promise<Access> {
  const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
  const owner = hex(crypto.getRandomValues(new Uint8Array(32)));
  const guest = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(owner))));
  return { guest, owner };
}

export class PortalError extends Error {
  constructor(readonly status: number) {
    super(status === 404 ? "This link has expired or been revoked." :
      status === 409 ? "The report changed. Check the latest version before responding." :
      status === 413 ? "This report is over 2 MB. Select fewer deliveries." :
      status === 400 ? "Check your report and selected deliveries." : "Can’t reach the local portal. Try again.");
  }
}
