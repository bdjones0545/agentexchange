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

export type SharedReport = {
  client: string;
  brand: Brand;
  title: string;
  intro: string;
  items: { title: string; date: string; text: string }[];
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
function field(value: unknown, max: number, optional = false, trim = true) {
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim())) throw new Error("Invalid field");
  return trim ? value.trim() : value;
}

// Project both at the editor boundary and on the server. No contract IDs or workspace metadata.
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
