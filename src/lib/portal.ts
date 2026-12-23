import type { ClientWorkspace } from "./clientReports";
import type { SharedReport, Reply } from "./sharedReport.js";
export { sharedReport, type Portal, type Reply, type SharedReport } from "./sharedReport.js";

export type Access = { guest: string; owner: string };
export type Selection = { organizationId: string; deliveryIds: string[] };
export type PortalCommand =
  | Selection & { action: "create"; report: SharedReport; days: number; owner: string }
  | { action: "view" }
  | { action: "reply"; version: number; decision: Reply["decision"]; note: string }
  | Selection & { action: "update"; version: number; owner: string; report: SharedReport }
  | { action: "revoke"; owner: string };
export type PortalRequest = PortalCommand & { guest: string };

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
      status === 401 ? "Sign in again to manage this link." :
      status === 400 ? "Check your report and selected deliveries." : "Can’t reach the portal. Try again.");
  }
}
