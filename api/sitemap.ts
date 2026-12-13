import { loadPublicData } from "../server/publicData.js";
import { sitemapXml } from "../server/sitemap.js";
import { publicCatalog } from "../server/catalog.js";

export async function GET(request: Request) {
  const catalog = new URL(request.url).searchParams.get("format") === "catalog";
  try {
    const data = await loadPublicData(undefined, true, !catalog);
    return new Response(catalog ? JSON.stringify(publicCatalog(data)) : sitemapXml(data), {
      headers: {
        "content-type": catalog ? "application/json; charset=utf-8" : "application/xml; charset=utf-8",
        "cache-control": "public, s-maxage=300, stale-while-revalidate=600",
        ...(catalog ? { "access-control-allow-origin":"*", "x-robots-tag":"noindex" } : {}),
      },
    });
  } catch {
    return new Response("Directory temporarily unavailable", {status:503, headers:{"retry-after":"60","cache-control":"no-store"}});
  }
}
