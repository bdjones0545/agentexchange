import { skillCheck, type SkillPass } from "../src/lib/skillChecks.js";
import { escapeXml } from "./sitemap.js";

/** A small image a seller can put in a README or on a site. It always shows the listing's current passes. */
export function skillBadgeSvg(passes: readonly SkillPass[]): string {
  const left = "AgentExchange";
  const right = passes.length > 1 ? `${passes.length} skill checks passed`
    : passes.length ? `${skillCheck(passes[0].check_id)!.badge} ${passes[0].score}/100` : "no current skill check";
  const width = (text: string) => Math.round(text.length * 6.7) + 18;
  const [a, b] = [width(left), width(right)];
  const label = escapeXml(`${left}: ${right}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${a + b}" height="24" role="img" aria-label="${label}"><title>${label}</title>`
    + `<clipPath id="r"><rect width="${a + b}" height="24" rx="6"/></clipPath>`
    + `<g clip-path="url(#r)"><rect width="${a}" height="24" fill="#111827"/><rect x="${a}" width="${b}" height="24" fill="${passes.length ? "#0f7a56" : "#4b5563"}"/></g>`
    + `<g fill="#fff" text-anchor="middle" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11"><text x="${a / 2}" y="16" textLength="${a - 18}">${escapeXml(left)}</text><text x="${a + b / 2}" y="16" textLength="${b - 18}">${escapeXml(right)}</text></g></svg>`;
}
