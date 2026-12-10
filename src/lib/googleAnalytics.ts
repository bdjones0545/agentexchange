/**
 * Google Analytics 4 for the public site: page views on the same public pages
 * as the Meta Pixel, and one sign_up when a new account is made.
 *
 * Off until GA_MEASUREMENT_ID holds a G- measurement ID. The ID is public
 * (every page that loads the tag shows it), so it lives here like the pixel ID.
 * With an empty or malformed ID nothing loads and nothing is sent, and the
 * privacy policy leaves out its Google Analytics section.
 *
 * Google serves this stream's tag from a Tag Manager container, and that
 * container's GA tag ignores the page's own config. Its automatic events, its
 * user-provided data scan and its own page view were switched off there, and
 * the same three settings this file passes to `config` were added to it. If the
 * container is ever edited back, the scrubbed page address set first in the
 * queue still keeps private links out of anything it sends.
 */
import { isAppUserAgent, isPixelPage, refusesTracking, sameSite, type PrivacySignals } from "./metaPixel.js";

/**
 * Property "AgentExchange" (568855340), web stream 16518003736, in the
 * "Default Account for Firebase" Analytics account (a282279498). The stream's
 * tag is Tag Manager container GTM-NNXRGLBD.
 */
export const GA_MEASUREMENT_ID = "G-EMQ9ZRTF44";

export const GA_SCRIPT = "https://www.googletagmanager.com/gtag/js";

/**
 * Query parameters Google Analytics reads for campaigns and Google Ads: the nine
 * utm_ keys GA4 knows and the ad click IDs. Everything else is dropped, and so is
 * any of these whose value holds an "@", so a campaign tag with an email in it
 * (utm_content=jane@example.com) never hands Google that email.
 */
const ATTRIBUTION_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "utm_source_platform",
  "utm_creative_format",
  "utm_marketing_tactic",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "gad_source",
  "gad_campaignid",
]);

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** The measurement ID to use, or null when it is empty or not a GA4 measurement ID. */
export function measurementIdFrom(configured: string): string | null {
  const id = configured.trim();
  return /^G-[A-Z0-9]{4,20}$/.test(id) ? id : null;
}

export function gaScriptUrl(id: string): string {
  return `${GA_SCRIPT}?id=${encodeURIComponent(id)}`;
}

/** The same rules as the Meta Pixel: a valid ID, not the iPhone app, no Global Privacy Control or Do Not Track. */
export function gaAllowed(configured: string, signals: PrivacySignals): boolean {
  return measurementIdFrom(configured) !== null && !isAppUserAgent(signals.userAgent) && !refusesTracking(signals);
}

/**
 * The page address Google receives: origin and path, plus only campaign tags and
 * Google Ads click IDs, none holding an "@". The rest of the query string and the #fragment stay
 * out, so /sign-up?redirect=%2Fcontracts%2F<id>%3Fpay%3D1 arrives as /sign-up
 * and a ?code= from a sign-in link never arrives at all.
 */
export function pageLocation(href: string): string {
  try {
    const url = new URL(href);
    const kept = new URLSearchParams();
    for (const [key, value] of url.searchParams) if (ATTRIBUTION_PARAMS.has(key) && !value.includes("@")) kept.append(key, value);
    const search = kept.toString();
    return `${url.origin}${normalizePath(url.pathname)}${search ? `?${search}` : ""}`;
  } catch {
    return "";
  }
}

/**
 * The referrer Google receives. Another site becomes its origin, which is all
 * Google needs to name the source. A page on this site keeps its path only when
 * it is one of the public pages; a signed-in page becomes the origin.
 */
export function pageReferrer(referrer: string, pageHref: string): string {
  if (!referrer) return "";
  try {
    const from = new URL(referrer);
    if (from.protocol !== "https:" && from.protocol !== "http:") return "";
    if (!sameSite(from, new URL(pageHref))) return `${from.origin}/`;
    const path = normalizePath(from.pathname);
    return isPixelPage(path) ? `${from.origin}${path}` : `${from.origin}/`;
  } catch {
    return "";
  }
}

type Gtag = (...args: unknown[]) => void;

export type GaHost = {
  /** The browser window: where gtag keeps dataLayer and reads the ga-disable-<ID> switch. */
  target: { dataLayer?: unknown[]; gtag?: Gtag; [key: string]: unknown };
  addScript(src: string): void;
  signals(): PrivacySignals;
  href(): string;
  referrer(): string;
  title(): string;
};

export type SignUpMethod = "email" | "google";

export function createGoogleAnalytics(configured: string, host: () => GaHost | null) {
  let gtag: Gtag | null = null;
  let lastPath: string | null = null;
  let lastHref: string | null = null;
  let referrer: string | null = null;
  let onPublicPage = false;
  let signUpPending = false;

  /** Google's opt-out switch: while window["ga-disable-<ID>"] is true, the tag sends nothing. */
  function setDisabled(h: GaHost, disabled: boolean) {
    const id = measurementIdFrom(configured);
    if (id) h.target[`ga-disable-${id}`] = disabled;
  }

  function page(h: GaHost) {
    const href = h.href();
    return { page_location: pageLocation(href), page_referrer: pageReferrer(referrer ?? h.referrer(), href) };
  }

  /**
   * Google's gtag.js snippet, written out so it runs only when allowed. gtag.js
   * reads only `arguments` objects from dataLayer, not arrays. The scrubbed page
   * goes first, before js and config.
   */
  function ready(h: GaHost): Gtag | null {
    const id = measurementIdFrom(configured);
    if (!id || !gaAllowed(configured, h.signals())) return null;
    if (gtag) {
      gtag("set", page(h));
    } else {
      const dataLayer = (h.target.dataLayer = h.target.dataLayer ?? []);
      const g: Gtag = h.target.gtag ?? function gtag() {
        dataLayer.push(arguments);
      };
      h.target.gtag = g;
      g("set", page(h));
      g("js", new Date());
      // Each public page sends its own page_view. Google signals and ad personalization stay off.
      g("config", id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
      h.addScript(gaScriptUrl(id));
      gtag = g;
    }
    setDisabled(h, false);
    return gtag;
  }

  return {
    /**
     * Call on every route change. Sends a page_view when the path changed to a
     * public page; on any other page the tag is switched off, so signed-in
     * screens send nothing even though gtag.js stays loaded.
     */
    pageView(pathname: string) {
      const h = host();
      if (!h) return;
      const path = normalizePath(pathname);
      if (path === lastPath) return;
      // A route change inside the app has no new document.referrer, so the page before it stands in.
      referrer = lastHref ?? h.referrer();
      lastPath = path;
      lastHref = h.href();
      onPublicPage = isPixelPage(path);
      if (!onPublicPage) {
        if (gtag && !signUpPending) setDisabled(h, true);
        return;
      }
      ready(h)?.("event", "page_view", { page_title: h.title() });
    },
    /** After an email sign-up or a Google sign-in created a new account. */
    signUp(method: SignUpMethod) {
      const h = host();
      if (!h) return;
      const g = ready(h);
      if (!g) return;
      signUpPending = true;
      // gtag.js runs queued commands once it loads, so on a signed-in page the switch goes back off only after the hit is sent (or after 3 s).
      g("event", "sign_up", {
        method,
        event_callback: () => {
          signUpPending = false;
          if (!onPublicPage) setDisabled(h, true);
        },
        event_timeout: 3000,
      });
    },
  };
}

function browserHost(): GaHost | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const nav = window.navigator as Navigator & { globalPrivacyControl?: unknown };
  return {
    target: window as unknown as GaHost["target"],
    addScript(src) {
      const script = document.createElement("script");
      script.async = true;
      script.src = src;
      document.head.appendChild(script);
    },
    signals: () => ({
      userAgent: nav.userAgent,
      globalPrivacyControl: nav.globalPrivacyControl,
      doNotTrack: nav.doNotTrack ?? (window as unknown as { doNotTrack?: unknown }).doNotTrack,
    }),
    href: () => window.location.href,
    referrer: () => document.referrer,
    title: () => document.title,
  };
}

export const googleAnalytics = createGoogleAnalytics(GA_MEASUREMENT_ID, browserHost);
