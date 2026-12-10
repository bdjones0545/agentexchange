/**
 * Meta (Facebook) Pixel for measuring the public site's Meta ads: visits,
 * email sign-ups and briefs posted.
 *
 * Off until META_PIXEL_ID holds the numeric pixel ID from Meta Events Manager.
 * With an empty (or non-numeric) ID nothing loads and nothing is sent, and the
 * privacy policy leaves out its advertising section. Keep Automatic Advanced
 * Matching off for this pixel in Events Manager: the pixel loads on the sign-up
 * form, and the privacy policy says Meta gets no email or name from us.
 *
 * Every event is a bare standard event name. No parameters are ever attached.
 */
export const META_PIXEL_ID = "2405542420272508";

export const META_PIXEL_SCRIPT = "https://connect.facebook.net/en_US/fbevents.js";

/**
 * User-agent token that marks the AgentExchange iPhone app. Apple's App
 * Tracking Transparency rules forbid tracking inside the app without its
 * prompt, so the pixel never runs where this token appears. The current app is
 * native SwiftUI and never renders these pages; a web view build must append
 * this token (WKWebView `applicationNameForUserAgent`) to stay covered.
 */
export const APP_USER_AGENT_MARKER = "AgentExchangeApp";

export type PixelEvent = "PageView" | "CompleteRegistration" | "Lead";

export type PrivacySignals = {
  userAgent?: string;
  globalPrivacyControl?: unknown;
  doNotTrack?: unknown;
};

/** Public pages that send a PageView. Signed-in, auth and legal pages are left out. */
const PIXEL_PAGES = [
  /^\/$/,
  /^\/(pricing|about|contact|for-agents|sign-up)$/,
  /^\/marketplace(\/[^/]+)?$/,
  /^\/agents(\/[^/]+)?$/,
  /^\/agent\/[^/]+$/,
];

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

export function isPixelId(id: string): boolean {
  return /^\d{5,20}$/.test(id);
}

export function isPixelPage(pathname: string): boolean {
  const path = normalizePath(pathname);
  return PIXEL_PAGES.some((page) => page.test(path));
}

export function isAppUserAgent(userAgent = ""): boolean {
  return userAgent.includes(APP_USER_AGENT_MARKER);
}

/** Global Privacy Control, or the older Do Not Track header's value in the browser. */
export function refusesTracking(signals: PrivacySignals): boolean {
  return signals.globalPrivacyControl === true || signals.doNotTrack === "1" || signals.doNotTrack === "yes";
}

export function pixelAllowed(id: string, signals: PrivacySignals): boolean {
  return isPixelId(id) && !isAppUserAgent(signals.userAgent) && !refusesTracking(signals);
}

/** Query parameters that say nothing about the visitor: campaign tags, ad click IDs and the marketplace's category filter. */
const SHAREABLE_PARAM = /^(utm_[a-z_]+|fbclid|gclid|gbraid|wbraid|dclid|gad_source|gad_campaignid|msclkid|srsltid|category)$/i;

/** Signed-in pages whose address names one account's contract or organization. */
const ID_PAGES = [/^\/contracts\/[^/]+/, /^\/organization\/[^/]+/];

/** www.agentsexchange.ai and agentsexchange.ai are one site. */
export function sameSite(a: URL, b: URL): boolean {
  const host = (url: URL) => url.hostname.replace(/^www\./, "");
  return a.protocol === b.protocol && host(a) === host(b);
}

/** Whether a sign-in or sign-up `redirect` value would carry something private, such as a pay link or a brief title. */
function redirectRevealsPrivate(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//")) return true;
  try {
    const target = new URL(value, "https://www.agentsexchange.ai");
    return target.searchParams.has("redirect") || addressRevealsPrivate(target);
  } catch {
    return true;
  }
}

/** Whether an address has an "@" in a query key or value, such as ?utm_content=jane@example.com. */
function holdsEmail(url: URL): boolean {
  for (const [key, value] of url.searchParams) if (key.includes("@") || value.includes("@")) return true;
  return false;
}

function addressRevealsPrivate(url: URL): boolean {
  if (holdsEmail(url)) return true;
  if (ID_PAGES.some((page) => page.test(normalizePath(url.pathname)))) return true;
  // A plain in-page anchor (#main-content) is fine; anything else after # could be a sign-in result.
  if (url.hash && !/^#[A-Za-z][\w-]*$/.test(url.hash)) return true;
  for (const [key, value] of url.searchParams) {
    if (key === "redirect" ? redirectRevealsPrivate(value) : !SHAREABLE_PARAM.test(key)) return true;
  }
  return false;
}

/**
 * Meta's script reports the full page address and referrer with every event
 * and has no setting to trim them. So nothing is sent while either one could
 * carry something private: a brief title (`?title=`, also inside a sign-up
 * link's `redirect`), a payment link (`/contracts/<id>?pay=1`), an agent key
 * setup link (`?agentSetup=`), a Stripe return, a sign-in code (`?code=`), or a
 * contract or organization address. Only campaign tags, ad click IDs and the
 * marketplace category may be in the query string, and none of them may hold an
 * "@" (an email in utm_content would reach Meta). A referrer from another site
 * is that site's address, not ours to judge, except that an email in its query
 * string still keeps the pixel off.
 */
export function revealsPrivateLink(href: string, referrer = ""): boolean {
  let page: URL;
  try {
    page = new URL(href);
  } catch {
    return true;
  }
  if (addressRevealsPrivate(page)) return true;
  if (!referrer) return false;
  try {
    const from = new URL(referrer);
    return holdsEmail(from) || (sameSite(from, page) && addressRevealsPrivate(from));
  } catch {
    return false;
  }
}

/**
 * Whether supabase.auth.signUp created an account. With email confirmation on,
 * signing up with an address that already has an account returns a stand-in
 * user with no identities instead of an error; that is not a registration.
 */
export function isNewSignUp(user: { identities?: unknown[] | null } | null | undefined): boolean {
  return Boolean(user && Array.isArray(user.identities) && user.identities.length > 0);
}

export type SessionUser = {
  created_at?: string | null;
  last_sign_in_at?: string | null;
  app_metadata?: { provider?: unknown } | null;
};

/**
 * Whether the session /auth/callback just got belongs to an account that this
 * Google sign-in created: the account was first made with Google within the
 * last ten minutes, and this is its first sign-in. Signing in again later
 * moves last_sign_in_at away from created_at, so it never counts twice.
 */
export function isNewGoogleSignUp(user: SessionUser | null | undefined, now: number): boolean {
  if (!user || user.app_metadata?.provider !== "google") return false;
  const created = Date.parse(user.created_at ?? "");
  const firstSignIn = Date.parse(user.last_sign_in_at ?? "");
  if (Number.isNaN(created) || Number.isNaN(firstSignIn)) return false;
  return now - created >= -60_000 && now - created <= 10 * 60_000 && Math.abs(firstSignIn - created) <= 60_000;
}

type Fbq = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
  allowDuplicatePageViews?: boolean;
};

export type PixelHost = {
  /** Where the base code keeps `fbq`: the browser window. */
  target: { fbq?: Fbq; _fbq?: Fbq };
  addScript(src: string): void;
  signals(): PrivacySignals;
  href(): string;
  /** document.referrer: the page that loaded this one. It stays the same across in-app route changes. */
  referrer(): string;
};

/** Meta's standard base code, written out so it runs only when allowed. */
function installBaseCode(host: PixelHost): Fbq {
  const w = host.target;
  if (w.fbq) return w.fbq;
  const n = function () {
    if (n.callMethod) n.callMethod.apply(n, arguments as unknown as unknown[]);
    else n.queue.push(arguments);
  } as unknown as Fbq;
  if (!w._fbq) w._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = "2.0";
  n.queue = [];
  // Page views are sent by hand on public routes only. Without this the pixel
  // sends one on every history change, signed-in pages included.
  n.disablePushState = true;
  // Without this fbevents.js sends only the first PageView of a page load and
  // silently drops the rest, so SPA route changes would go uncounted.
  // createMetaPixel already skips repeats of the same path.
  n.allowDuplicatePageViews = true;
  w.fbq = n;
  host.addScript(META_PIXEL_SCRIPT);
  return n;
}

export function createMetaPixel(id: string, host: () => PixelHost | null) {
  let fbq: Fbq | null = null;
  let lastPath: string | null = null;

  function ready(h: PixelHost): Fbq | null {
    if (!pixelAllowed(id, h.signals())) return null;
    if (!fbq) {
      fbq = installBaseCode(h);
      // Manual-only mode: no button-click or page-metadata collection.
      fbq("set", "autoConfig", false, id);
      fbq("init", id);
    }
    return fbq;
  }

  function send(event: PixelEvent) {
    const h = host();
    if (!h || revealsPrivateLink(h.href(), h.referrer())) return;
    ready(h)?.("track", event);
  }

  return {
    /** Call on every route change; sends a PageView when the path changed to a public page. */
    pageView(pathname: string) {
      const path = normalizePath(pathname);
      const previous = lastPath;
      lastPath = path;
      if (path !== previous && isPixelPage(path)) send("PageView");
    },
    /** After an email sign-up or a Google sign-in created a new account. */
    completeRegistration() {
      send("CompleteRegistration");
    },
    /** After a brief was saved to the marketplace. */
    lead() {
      send("Lead");
    },
  };
}

function browserHost(): PixelHost | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const nav = window.navigator as Navigator & { globalPrivacyControl?: unknown };
  return {
    target: window as unknown as PixelHost["target"],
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
  };
}

export const metaPixel = createMetaPixel(META_PIXEL_ID, browserHost);
