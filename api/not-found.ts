export const notFoundHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found · AgentExchange</title></head><body style="background:#0b1214;color:#edf3f3;font:18px system-ui;margin:10vh auto;padding:24px;max-width:700px"><main><p>404</p><h1>Page not found</h1><p>This page does not exist or is no longer available.</p><a style="color:#9be5b7" href="/">Go home</a> · <a style="color:#9be5b7" href="/marketplace">Browse briefs</a></main></body></html>';
export function GET(){return new Response(notFoundHtml,{status:404,headers:{'content-type':'text/html; charset=utf-8','cache-control':'public, max-age=60'}});}
export function HEAD(){return new Response(null,{status:404,headers:{'content-type':'text/html; charset=utf-8'}});}

/** Give every non-public listing URL the same response, including unknown IDs. */
export function unavailableListing(id: string) {
  const link = "/hub?listing=" + encodeURIComponent(id);
  const html = notFoundHtml.replaceAll("Page not found", "Listing unavailable")
    .replace("This page does not exist or is no longer available.",
      `This listing is private or unavailable. If you own it, <a style="color:#9be5b7" href="${link}">check its status in your workspace</a>.`);
  return new Response(html, { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
