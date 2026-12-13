import type { ContractDispute, ContractWorkspace, LocalContract } from "../state/marketplaceTypes";

export type ReportItem = {
  key: string;
  contractId: string;
  title: string;
  date: string;
  text: string;
};

export type ClientWorkspace = {
  id: string;
  name: string;
  orders: Pick<LocalContract, "id" | "title" | "status" | "startDate">[];
  items: ReportItem[];
};

export function hasApprovedText(item: ContractWorkspace["deliverables"][number]) {
  return item.status === "approved" && item.notes.trim().length > 0;
}

/** Reduce the contract data to fields available in the report editor. Never join by display name. */
export function clientWorkspaces(
  contracts: LocalContract[],
  workspaces: ContractWorkspace[],
  disputes: ContractDispute[],
  canDecide: (order: LocalContract) => boolean,
) {
  const clients = new Map<string, ClientWorkspace>();
  const work = new Map(workspaces.map(row => [row.contractId, row.deliverables]));
  const blocked = new Set(disputes.filter(d => d.status !== "Resolved").map(d => d.contractId));
  for (const order of contracts) {
    if (!order.organizationId || !canDecide(order)) continue;
    const { organizationId: id, organization: name } = order;
    const client: ClientWorkspace = clients.get(id) ?? { id, name, orders: [], items: [] };
    clients.set(id, client);
    client.orders.push({ id: order.id, title: order.title, status: order.status, startDate: order.startDate });
    if (order.status !== "Completed" || order.paymentStatus === "refunded" || blocked.has(order.id)) continue;
    for (const item of work.get(order.id) ?? []) {
      if (!hasApprovedText(item)) continue;
      client.items.push({
        key: JSON.stringify([order.id, item.id]),
        contractId: order.id,
        title: item.title || order.title,
        date: item.approvedAt || item.submittedAt || item.createdAt,
        text: item.notes,
      });
    }
  }
  for (const client of clients.values()) {
    client.orders.sort((a, b) => b.startDate.localeCompare(a.startDate));
    client.items.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  }
  return [...clients.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function reportDate(date: string) {
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export const colors = {
  Pine: "#14634e", Cobalt: "#294fa4", Copper: "#98431c", Plum: "#743e74", Ink: "#263548",
};
export type Brand = { name: string; color: string; logo: string };
export const defaultBrand: Brand = { name: "", color: colors.Pine, logo: "" };
export const maxLogoSize = 300 * 1024;

export function readBrand(value: string | null): Brand {
  try {
    const input = JSON.parse(value ?? "null");
    return {
      name: typeof input?.name === "string" ? input.name.slice(0, 80) : "",
      color: typeof input?.color === "string" && /^#[a-f0-9]{6}$/i.test(input.color) ? input.color : colors.Pine,
      logo: typeof input?.logo === "string" && input.logo.length <= maxLogoSize * 4 / 3 + 40 &&
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(input.logo) ? input.logo : "",
    };
  } catch {
    return defaultBrand;
  }
}
