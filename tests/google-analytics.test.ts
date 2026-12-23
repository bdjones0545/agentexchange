import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GA_MEASUREMENT_ID,
  GA_SCRIPT,
  createGoogleAnalytics,
  gaAllowed,
  gaScriptUrl,
  measurementIdFrom,
  pageLocation,
  pageReferrer,
  type GaHost,
} from "../src/lib/googleAnalytics";
import { APP_USER_AGENT_MARKER, createMetaPixel, type PixelHost, type PrivacySignals } from "../src/lib/metaPixel";

const ID = "G-TEST1234";
const SITE = "https://www.agentsexchange.ai";
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** A fake browser that records gtag calls and script tags instead of loading Google's code. */
function gaFor(id: string, options: { signals?: PrivacySignals; referrer?: string } = {}) {
  const scripts: string[] = [];
  const target: GaHost["target"] = {};
  let href = `${SITE}/`;
  const host: GaHost = {
    target,
    addScript: (src) => { scripts.push(src); },
    signals: () => options.signals ?? { userAgent: SAFARI },
    href: () => href,
    referrer: () => options.referrer ?? "",
    title: () => `Title of ${new URL(href).pathname}`,
  };
  const ga = createGoogleAnalytics(id, () => host);
  const go = (path: string) => { href = new URL(path, SITE).href; };
  const visit = (path: string) => { go(path); ga.pageView(new URL(path, SITE).pathname); };
  const calls = () => (target.dataLayer ?? []).map((args) => Array.from(args as ArrayLike<unknown>));
  const events = () => calls().filter((call) => call[0] === "event").map((call) => call[1]);
  const disabled = () => target[`ga-disable-${id}`];
  return { ga, target, scripts, calls, events, disabled, visit, go };
}

describe("Google Analytics switch", () => {
  it("is either off (empty) or a GA4 measurement ID", () => {
    expect(GA_MEASUREMENT_ID === "" || measurementIdFrom(GA_MEASUREMENT_ID) === GA_MEASUREMENT_ID).toBe(true);
  });

  it("accepts only G- measurement IDs", () => {
    expect(measurementIdFrom("")).toBeNull();
    expect(measurementIdFrom("UA-12345-1")).toBeNull();
    expect(measurementIdFrom("GTM-NNXRGLBD")).toBeNull();
    expect(measurementIdFrom("G-abc123")).toBeNull();
    expect(measurementIdFrom("G-EMQ9ZRTF44'); alert(1);//")).toBeNull();
    expect(measurementIdFrom(" G-EMQ9ZRTF44 ")).toBe("G-EMQ9ZRTF44");
    expect(gaScriptUrl("G-EMQ9ZRTF44")).toBe(`${GA_SCRIPT}?id=G-EMQ9ZRTF44`);
  });

  it("loads nothing and sends nothing without an ID", () => {
    const { ga, visit, scripts, target } = gaFor("");
    visit("/");
    ga.signUp("email");
    expect(scripts).toEqual([]);
    expect(target.dataLayer).toBeUndefined();
  });

  it("stays off when there is no browser (server rendering)", () => {
    const ga = createGoogleAnalytics(ID, () => null);
    expect(() => { ga.pageView("/"); ga.signUp("email"); }).not.toThrow();
  });
});

describe("where Google Analytics may run", () => {
  it("never runs in the iPhone app or with Global Privacy Control or Do Not Track", () => {
    for (const signals of [
      { userAgent: `${SAFARI} ${APP_USER_AGENT_MARKER}/1.0` },
      { userAgent: SAFARI, globalPrivacyControl: true },
      { userAgent: SAFARI, doNotTrack: "1" },
    ]) {
      expect(gaAllowed(ID, signals)).toBe(false);
      const { ga, visit, scripts, target } = gaFor(ID, { signals });
      visit("/");
      ga.signUp("email");
      expect(scripts).toEqual([]);
      expect(target.dataLayer).toBeUndefined();
    }
    expect(gaAllowed(ID, { userAgent: SAFARI })).toBe(true);
  });

  it("does not load for a visit that starts on a signed-in page", () => {
    const { visit, scripts, target } = gaFor(ID);
    visit("/account");
    visit("/contracts/c-1");
    expect(scripts).toEqual([]);
    expect(target.dataLayer).toBeUndefined();
  });
});

describe("what Google receives", () => {
  it.each([
    ["/?utm_source=meta&utm_medium=paid_social&fbclid=IwAR0abc&email=someone%40example.com#frag", "/?utm_source=meta&utm_medium=paid_social"],
    ["/sign-up?redirect=%2Fcontracts%2F3cea263d%3Fpay%3D1", "/sign-up"],
    ["/sign-up?redirect=%2Fpost-opportunity%3Ftitle%3DClean%2520my%2520CRM", "/sign-up"],
    ["/?code=0b7c1c9e-4f1a-4e43-9d0a-1a2b3c4d5e6f", "/"],
    ["/pricing#access_token=abc&refresh_token=def", "/pricing"],
    ["/pricing/?gclid=abc&gbraid=b&wbraid=w&dclid=d&gad_source=1&gad_campaignid=9&msclkid=m", "/pricing?gclid=abc&gbraid=b&wbraid=w&dclid=d&gad_source=1&gad_campaignid=9"],
    ["/marketplace?category=Research", "/marketplace"],
    ["/account?agentSetup=3d9d84a3", "/account"],
    ["/?utm_source=newsletter&utm_content=jane%40example.com", "/?utm_source=newsletter"],
    ["/?utm_campaign=spring&utm_term=jane@example.com&gclid=a%40b", "/?utm_campaign=spring"],
    ["/?utm_email=jane&utm_user=42&utm_source=meta", "/?utm_source=meta"],
  ])("page_location of %s is %s", (path, expected) => {
    expect(pageLocation(SITE + path)).toBe(SITE + expected);
  });

  it("keeps all nine GA4 campaign keys", () => {
    const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "utm_source_platform", "utm_creative_format", "utm_marketing_tactic"];
    const query = keys.map((key) => `${key}=x`).join("&");
    expect(pageLocation(`${SITE}/?${query}`)).toBe(`${SITE}/?${query}`);
  });

  it("returns nothing for an address it can't read", () => {
    expect(pageLocation("not a url")).toBe("");
  });

  it.each([
    ["", ""],
    ["https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.agentsexchange.ai%2F&h=AT0abc", "https://l.facebook.com/"],
    ["https://mail.google.com/mail/u/0/#inbox/FMfcgz", "https://mail.google.com/"],
    [`${SITE}/pricing?utm_source=x`, `${SITE}/pricing`],
    [`${SITE}/contracts/3cea263d?pay=1`, `${SITE}/`],
    ["https://agentsexchange.ai/reset-password?code=abc", "https://agentsexchange.ai/"],
    [`${SITE}/sign-in?redirect=%2Fcontracts%2F3cea263d`, `${SITE}/`],
    [`${SITE}/sign-up?redirect=%2Fcontracts%2F3cea263d`, `${SITE}/sign-up`],
    ["android-app://com.google.android.gm/", ""],
    ["not a url", ""],
  ])("page_referrer of %j is %j", (referrer, expected) => {
    expect(pageReferrer(referrer, `${SITE}/`)).toBe(expected);
  });
});

describe("page views", () => {
  it("queues the scrubbed page first, then js and config, and loads Google's script once", () => {
    const { visit, calls, scripts, target } = gaFor(ID, { referrer: "https://l.facebook.com/l.php?u=x" });
    visit("/sign-up?redirect=%2Fcontracts%2F3cea263d%3Fpay%3D1");
    const queue = calls();
    expect(queue[0]).toEqual(["set", { page_location: `${SITE}/sign-up`, page_referrer: "https://l.facebook.com/" }]);
    expect(queue[1][0]).toBe("js");
    expect(queue[1][1]).toBeInstanceOf(Date);
    expect(queue[2]).toEqual(["config", ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false }]);
    expect(queue[3]).toEqual(["event", "page_view", { page_title: "Title of /sign-up" }]);
    expect(scripts).toEqual([`${GA_SCRIPT}?id=${ID}`]);
    expect(typeof target.gtag).toBe("function");
  });

  it("pushes arguments objects, not arrays, the way Google's snippet does", () => {
    const { visit, target } = gaFor(ID);
    visit("/");
    for (const entry of target.dataLayer ?? []) {
      expect(Array.isArray(entry)).toBe(false);
      expect(Object.prototype.toString.call(entry)).toBe("[object Arguments]");
    }
  });

  it("sends one page_view per public route change, and the page before stands in as referrer", () => {
    const { visit, calls, events, scripts } = gaFor(ID, { referrer: "https://www.google.com/" });
    visit("/?utm_source=meta");
    visit("/");
    visit("/pricing");
    visit("/account");
    visit("/marketplace");
    expect(scripts).toHaveLength(1);
    expect(events()).toEqual(["page_view", "page_view", "page_view"]);
    const sets = calls().filter((call) => call[0] === "set").map((call) => call[1]);
    expect(sets).toEqual([
      { page_location: `${SITE}/?utm_source=meta`, page_referrer: "https://www.google.com/" },
      { page_location: `${SITE}/pricing`, page_referrer: `${SITE}/` },
      // Came from a signed-in page, so only the site is named.
      { page_location: `${SITE}/marketplace`, page_referrer: `${SITE}/` },
    ]);
  });

  it("switches the tag off on signed-in pages and back on for public ones", () => {
    const { visit, disabled, events } = gaFor(ID);
    visit("/");
    expect(disabled()).toBe(false);
    visit("/contracts");
    expect(disabled()).toBe(true);
    visit("/settings");
    expect(disabled()).toBe(true);
    visit("/agents");
    expect(disabled()).toBe(false);
    expect(events()).toEqual(["page_view", "page_view"]);
  });

  it("never sends a token, email, brief title or private path", () => {
    const { ga, visit, go, calls } = gaFor(ID, { referrer: `${SITE}/reset-password?code=secret-code` });
    visit("/?email=someone%40example.com&utm_source=meta");
    visit("/sign-up?redirect=%2Fcontracts%2F3cea263d-247e-44bc%3Fpay%3D1");
    ga.signUp("email");
    visit("/auth/callback?code=secret-code");
    go("/account?agentSetup=3d9d84a3");
    ga.signUp("google");
    visit("/contracts/3cea263d-247e-44bc?pay=1");
    const sent = JSON.stringify(calls());
    for (const secret of ["someone", "%40", "@", "secret-code", "3cea263d", "3d9d84a3", "pay=1", "redirect", "reset-password", "auth/callback", "contracts"]) expect(sent).not.toContain(secret);
  });
});

describe("sign-ups", () => {
  it("sends sign_up with the method on the sign-up page", () => {
    const { ga, visit, calls } = gaFor(ID);
    visit("/sign-up");
    ga.signUp("email");
    const last = calls().at(-1)!;
    expect(last[0]).toBe("event");
    expect(last[1]).toBe("sign_up");
    expect(last[2]).toMatchObject({ method: "email", event_timeout: 3000 });
  });

  it("after a Google sign-up on a signed-in page, loads the tag for that one event and switches it off once sent", () => {
    const { ga, visit, go, calls, scripts, disabled, events } = gaFor(ID);
    visit("/auth/callback");
    expect(scripts).toEqual([]);
    go("/account");
    ga.signUp("google");
    expect(scripts).toHaveLength(1);
    expect(calls()[0]).toEqual(["set", { page_location: `${SITE}/account`, page_referrer: "" }]);
    expect(disabled()).toBe(false);
    // The route change to /account must not cut the hit off before gtag.js sends it.
    visit("/account");
    expect(disabled()).toBe(false);
    const callback = (calls().at(-1)![2] as { event_callback: () => void }).event_callback;
    callback();
    expect(disabled()).toBe(true);
    expect(events()).toEqual(["sign_up"]);
  });

  it("leaves the tag on after the sign_up callback when the visitor is still on a public page", () => {
    const { ga, visit, calls, disabled } = gaFor(ID);
    visit("/sign-up");
    ga.signUp("email");
    (calls().at(-1)![2] as { event_callback: () => void }).event_callback();
    expect(disabled()).toBe(false);
  });
});

describe("same pages as the Meta Pixel", () => {
  const appRoutes = [...readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8").matchAll(/path="([^"]+)"/g)].map((m) => m[1]);
  const vercelRoutes = (JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as { rewrites: { source: string }[] }).rewrites
    .map((rewrite) => rewrite.source)
    .filter((source) => source.startsWith("/") && !source.includes("("));
  const legal = ["/terms", "/privacy", "/refunds", "/acceptable-use"];
  const paths = [...new Set([...appRoutes.filter((p) => p !== "*").map((p) => `/${p}`), ...vercelRoutes, ...legal, "/", "/missing", "/marketplace/a/b"])]
    .map((path) => path.replace(/:id/g, "0b7c1c9e"));

  it("covers every route the app and Vercel serve", () => {
    expect(appRoutes.length).toBeGreaterThan(25);
    expect(paths).toEqual(expect.arrayContaining(["/sign-up", "/contracts/0b7c1c9e", "/agent/0b7c1c9e", "/privacy"]));
  });

  it("sends a page view on exactly the pages where the pixel sends a PageView", () => {
    for (const path of paths) {
      const ga = gaFor(ID);
      ga.visit(path);
      const queue: unknown[] = [];
      const pixelHost: PixelHost = {
        target: {},
        addScript: () => {},
        signals: () => ({ userAgent: SAFARI }),
        href: () => SITE + path,
        referrer: () => "",
      };
      createMetaPixel("123456789012345", () => pixelHost).pageView(path);
      for (const args of pixelHost.target.fbq?.queue ?? []) queue.push(Array.from(args as ArrayLike<unknown>));
      const pixelSent = queue.some((call) => (call as unknown[])[1] === "PageView");
      expect({ path, ga: ga.events().includes("page_view") }).toEqual({ path, ga: pixelSent });
    }
  });
});
