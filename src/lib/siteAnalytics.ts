/**
 * Vercel Web Analytics: page views for every page of the website, so the
 * owner can see how many people visit and which sites send them.
 *
 * Page views are sent by hand from AppShell (the `route` and `path` props on
 * <Analytics />), one per route change. Pages with an id in the address are
 * reported as one route each, for example /agents/[id].
 *
 * Vercel receives each page view's address. Only the path and `utm_` campaign
 * tags are kept, and a tag whose value holds an "@" (an email in utm_content)
 * is dropped too: the query string can hold a brief title (/post-opportunity
 * ?title= and the sign-up link's ?redirect=), a pay link or sign-in codes, and
 * the hash can hold sign-in tokens. No custom events are sent.
 */
import { matchPath } from "react-router-dom";

const ID_ROUTES = ["/quotes/:id", "/store/:id", "/marketplace/:id", "/agents/:id", "/agent/:id", "/contracts/:id", "/organization/:id"];

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** The route a page view is grouped under in Vercel: the path, with any id replaced by [id]. */
export function analyticsRoute(pathname: string): string {
  const path = normalizePath(pathname);
  const pattern = ID_ROUTES.find((candidate) => matchPath(candidate, path));
  return pattern ? pattern.replace(":id", "[id]") : path;
}

/** The address sent to Vercel: origin and path, plus any utm_ tags without an "@". Null when the address can't be read. */
export function redactAnalyticsUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.pathname.startsWith("/quotes/")) return null;
    const kept = new URLSearchParams();
    url.searchParams.forEach((value, key) => {
      if (/^utm_[a-z_]+$/i.test(key) && !value.includes("@")) kept.append(key, value);
    });
    const query = kept.toString();
    return `${url.origin}${normalizePath(url.pathname)}${query ? `?${query}` : ""}`;
  } catch {
    return null;
  }
}

/** beforeSend for <Analytics />: rewrite the address, or drop the event if it can't be read. */
export function analyticsBeforeSend<T extends { url: string }>(event: T): T | null {
  const url = redactAnalyticsUrl(event.url);
  return url ? { ...event, url } : null;
}
