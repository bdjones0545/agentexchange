// What an assistant's servers and a person's browser meet: discovery, refusals,
// limits, what the log holds, and the pages. The database steps are covered in
// scripts/verify-assistant-db.py and assistants-real-schema.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assistantGet, assistantPost } from "../server/assistants/mcp";
import { redirectAllowed, redirectMatches } from "../server/assistants/oauth";
import { bucketOf } from "../server/assistants/http";
import { assistantRoute } from "../server/assistants/routes";
import { blockedWork, listed, parseInput, rowId, ToolRefusal, toolsFor, type AssistantDeps } from "../server/assistants/tools";
import { AssistantRow } from "../src/components/ConnectedAssistants";
import { ASSISTANT_TOOLS, scopeOf, type AssistantAccess } from "../src/content/assistants";
import { ConnectChoices } from "../src/routes/ConnectPage";
import { ConnectorPage } from "../src/routes/ConnectorPage";
import { isPixelPage } from "../src/lib/metaPixel";
import { redactAnalyticsUrl } from "../src/lib/siteAnalytics";
import { fakeDb } from "./fakeSupabase";

const SITE = "https://www.agentsexchange.ai";
const TOKEN = `axo_${"a".repeat(43)}`;
const CLIENT = `axc_${"c".repeat(43)}`;
const LINK = "99999999-9999-4999-8999-999999999999";
const BACK = "https://assistant.test/callback";
afterEach(() => { vi.restoreAllMocks(); });

function server(opts: { access?: AssistantAccess; within?: (bucket: string) => boolean; missing?: boolean } = {}) {
  const buckets: string[] = [];
  const tables = { assistant_clients: [{ id: CLIENT, name: "Muse", redirect_uris: [BACK], auth_method: "none", secret_hash: null, verified: false }], assistant_codes: [] as Record<string, unknown>[] };
  const db = fakeDb({
    tables,
    rpc: (name, args) => {
      if (opts.missing) return { data: null, error: { message: "no such function", code: "PGRST202" } };
      if (name === "assistant_rate_hit") { buckets.push(String(args.p_bucket)); return { data: opts.within?.(String(args.p_bucket)) ?? true, error: null }; }
      if (name === "assistant_resolve_token") return { data: opts.access ? { linkId: LINK, userId: "u", profileId: "p", access: opts.access, dailyLimitCents: 0, assistant: "Muse" } : null, error: null };
      return { data: null, error: null };
    },
  });
  return { db, buckets, tables };
}
const post = (body: unknown, headers: Record<string, string> = {}) => new Request(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const mcp = (request: Request, s = server({ access: "read" }), open: AssistantDeps["open"] = async () => { throw new Error("private words"); }) =>
  assistantPost(request, { service: s.db, toolDeps: (session) => ({ session, service: s.db, money: null, now: Date.now, open }) });
const route = (step: string, init: RequestInit = {}, s = server(), person: { userId: string; email: null } | null = null) =>
  assistantRoute(new Request(`${SITE}/api/assistant?step=${step}`, init), { service: () => s.db, person: async () => person });

describe("finding and signing in to the connector", () => {
  it("tells an assistant with no token where to sign in", async () => {
    const response = await mcp(new Request(`${SITE}/mcp`, { method: "POST", body: "{}" }), server());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp", scope="marketplace:read marketplace:write marketplace:pay"`);
    expect((await mcp(post({}), server())).headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(await (await route("resource")).json()).toMatchObject({ resource: `${SITE}/mcp`, authorization_servers: [SITE], scopes_supported: scopeOf("pay").split(" ") });
    expect(await (await route("server")).json()).toMatchObject({ issuer: SITE, authorization_endpoint: `${SITE}/connect`, token_endpoint: `${SITE}/oauth/token`, registration_endpoint: `${SITE}/oauth/register`, revocation_endpoint: `${SITE}/oauth/revoke`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"] });
  });

  it("answers those addresses from the site's own rewrites, before the page catch-all", () => {
    const { rewrites, headers } = JSON.parse(readFileSync("vercel.json", "utf8")) as { rewrites: Array<{ source: string; destination: string }>; headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    const to = (path: string) => rewrites.find((item) => new RegExp(`^${item.source.replace(/\/:path\*/g, "(?:/.*)?").replace(/:[a-zA-Z]+(\([^)]*\))?/g, "[^/]+")}$`).test(path))?.destination;
    expect(to("/mcp")).toBe("/api/assistant-mcp");
    for (const step of ["register", "token", "revoke"]) expect(to(`/oauth/${step}`)).toBe(`/api/assistant?step=${step}`);
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) expect(to(path)).toBe("/api/assistant?step=resource");
    expect(to("/.well-known/oauth-authorization-server")).toBe("/api/assistant?step=server");
    expect(to("/connect")).toBe("/app.html");
    expect(to("/connector")).toBe("/api/public-page?path=/connector");
    const connect = Object.fromEntries(headers.find((item) => item.source === "/connect")!.headers.map((item) => [item.key, item.value]));
    expect(connect).toMatchObject({ "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" });
  });

  it("shows a person the help page and an assistant the refusal", () => {
    const visit = assistantGet(new Request(`${SITE}/mcp`, { headers: { accept: "text/html" } }));
    expect([visit.status, visit.headers.get("location")]).toEqual([302, `${SITE}/connector`]);
    expect(assistantGet(new Request(`${SITE}/mcp`)).status).toBe(401);
    expect(assistantGet(new Request(`${SITE}/mcp`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(405);
  });

  it("takes only safe answer addresses, and only registered ones", () => {
    for (const good of ["https://a.test/x?y=1", "http://localhost:3000/cb", "http://127.0.0.1/cb"]) expect(redirectAllowed(good)).toBe(true);
    for (const bad of ["http://a.test", "javascript:alert(1)", "https://a.test/#x", "https://u:p@a.test", "https://a.test/\n", "myapp://cb", "data:text/html,x", "//a.test"]) expect(redirectAllowed(bad)).toBe(false);
    expect(redirectMatches([BACK], BACK)).toBe(true);
    expect(redirectMatches(["http://127.0.0.1:1/cb"], "http://127.0.0.1:9999/cb")).toBe(true);
    for (const other of [`${BACK}/more`, `${BACK}?a=1`, "https://assistant.test.evil.test/callback"]) expect(redirectMatches([BACK], other)).toBe(false);
    expect(redirectMatches(["https://a.test:1/cb"], "https://a.test:2/cb")).toBe(false);
  });

  const good = { response_type: "code", client_id: CLIENT, redirect_uri: BACK, state: "s", code_challenge: "x".repeat(43), code_challenge_method: "S256" };
  const ask = (patch: Record<string, string>, step = "ask", extra: Record<string, unknown> = {}, person: { userId: string; email: null } | null = null, s = server()) =>
    route(step, { method: "POST", body: JSON.stringify({ query: new URLSearchParams({ ...good, ...patch }).toString(), ...extra }) }, s, person);

  it("describes the request, and never offers a way back to an address the app didn't register", async () => {
    expect(await (await ask({})).json()).toMatchObject({ ok: true, assistant: "Muse", verified: false, most: "pay", host: "assistant.test", cancel: expect.stringContaining("error=access_denied") });
    expect(await (await ask({ scope: "marketplace:read" })).json()).toMatchObject({ most: "read" });
    for (const patch of [{ redirect_uri: "https://evil.test/" }, { client_id: "axc_nope" }] as Array<Record<string, string>>) expect(await (await ask(patch)).json()).toMatchObject({ ok: false, back: null });
    for (const patch of [{ code_challenge_method: "plain" }, { response_type: "token" }, { resource: "https://other.test/mcp" }, { scope: "everything" }] as Array<Record<string, string>>) {
      const refusal = await (await ask(patch)).json() as { back: string };
      expect(refusal.back).toMatch(/^https:\/\/assistant\.test\/callback\?error=/);
      expect(new URL(refusal.back).searchParams.get("state")).toBe("s");
    }
  });

  it("connects only for someone signed in, and never past what was asked for or offered", async () => {
    expect((await ask({}, "approve", { access: "read", dailyLimitCents: 0 })).status).toBe(401);
    const me = { userId: "u", email: null };
    const s = server();
    expect(await (await ask({}, "approve", { access: "pay", dailyLimitCents: 25_000 }, me, s)).json()).toMatchObject({ ok: true, redirect: expect.stringMatching(/^https:\/\/assistant\.test\/callback\?code=axd_.+state=s&iss=/) });
    expect(s.tables.assistant_codes[0]).toMatchObject({ access: "pay", daily_limit_cents: 25_000 });
    expect(JSON.stringify(s.tables.assistant_codes)).not.toContain("axd_");
    for (const [patch, choice] of [[{ scope: "marketplace:read" }, { access: "write", dailyLimitCents: 0 }], [{}, { access: "pay", dailyLimitCents: 0 }], [{}, { access: "pay", dailyLimitCents: 9_999_999 }], [{}, { access: "read", dailyLimitCents: 25_000 }], [{}, { access: "all", dailyLimitCents: 0 }]] as const) expect((await ask(patch, "approve", choice, me)).status).toBe(400);
  });

  it("lets no other site read the browser steps, and any app read the sign-in ones", async () => {
    expect((await ask({})).headers.get("access-control-allow-origin")).toBeNull();
    expect((await route("server")).headers.get("access-control-allow-origin")).toBe("*");
  });

  it("speaks OAuth when it refuses", async () => {
    const send = (step: string, body: string, type = "application/x-www-form-urlencoded", s = server()) => route(step, { method: "POST", headers: { "content-type": type }, body }, s);
    const wrong = await send("token", "grant_type=authorization_code&client_id=nobody");
    expect([wrong.status, wrong.headers.get("www-authenticate"), (await wrong.json() as { error: string }).error]).toEqual([401, 'Basic realm="AgentExchange"', "invalid_client"]);
    expect(await (await send("token", "{}", "application/json")).json()).toMatchObject({ error: "invalid_request" });
    expect(await (await send("token", `client_id=${CLIENT}&client_id=${CLIENT}`)).json()).toMatchObject({ error: "invalid_request" });
    expect(await (await send("token", `client_id=${CLIENT}&grant_type=password`)).json()).toMatchObject({ error: "unsupported_grant_type" });
    expect((await send("token", "x".repeat(20_001))).status).toBe(413);
    expect(await (await send("register", JSON.stringify({ redirect_uris: ["javascript:alert(1)"] }), "application/json")).json()).toMatchObject({ error: "invalid_redirect_uri" });
    expect((await send("register", "{}", "application/json", server({ within: (bucket) => !bucket.startsWith("register-day:") }))).status).toBe(429);
    expect((await send("token", "a=1", undefined, server({ missing: true }))).status).toBe(503);
    expect((await route("token")).status).toBe(405);
    expect((await route("nothing")).status).toBe(404);
    expect((await route("muse-challenge&token=anything")).status).toBe(404);
  });
});

describe("the connector", () => {
  const call = (name: string, args: unknown = {}, id: unknown = 1) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

  it("opens, lists what the connection may use and answers pings", async () => {
    expect(await (await mcp(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }))).json()).toMatchObject({ result: { protocolVersion: "2025-06-18", serverInfo: { name: "agentexchange" } } });
    for (const [access, count] of [["read", 7], ["write", 16], ["pay", 20]] as const) {
      const { result } = await (await mcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }), server({ access }))).json() as { result: { tools: unknown[] } };
      expect(result.tools).toHaveLength(count);
    }
    expect((await mcp(post({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
  });

  it("does nothing a read-only connection may not do, and says how to allow it", async () => {
    const opened = vi.fn();
    const response = await mcp(post(call("buy_service")), server({ access: "read" }), opened as never);
    expect(await response.json()).toMatchObject({ result: { isError: true, structuredContent: { code: "NOT_PERMITTED", message: expect.stringContaining("connect AgentExchange again") } } });
    expect(opened).not.toHaveBeenCalled();
  });

  it("logs the tool and the outcome, never the words", async () => {
    const lines: string[] = [];
    for (const level of ["info", "error", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation((line: unknown) => { lines.push(String(line)); });
    const response = await mcp(post(call("search_services", { need: "my secret plan" })));
    expect(await response.json()).toMatchObject({ result: { isError: true, structuredContent: { code: "FAILED" } } });
    expect(lines.join("\n")).toContain('"tool":"search_services"');
    for (const secret of ["my secret plan", "private words", TOKEN]) expect(lines.join("\n")).not.toContain(secret);
  });

  it("limits calls per connection and actions that pay or reach someone more tightly", async () => {
    expect((await mcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }), server({ access: "read", within: (bucket) => !bucket.startsWith("calls:") }))).status).toBe(429);
    const s = server({ access: "write", within: (bucket) => !bucket.startsWith("sensitive:") });
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    expect(await (await mcp(post(call("send_message", { order_id: LINK, message: "hi", request_id: "r" })), s)).json()).toMatchObject({ result: { structuredContent: { code: "RATE_LIMITED" } } });
    expect(s.buckets).toEqual([bucketOf("calls", LINK), bucketOf("sensitive", LINK)]);
    // An address or account id isn't stored as it is.
    expect(s.buckets.join()).not.toContain(LINK);
  });

  it("refuses what isn't a call: broken, too large, too many", async () => {
    expect((await mcp(post("{"))).status).toBe(400);
    expect((await mcp(post("x".repeat(100_001)))).status).toBe(413);
    expect((await mcp(post(Array.from({ length: 6 }, (_, id) => ({ jsonrpc: "2.0", id, method: "ping" }))))).status).toBe(400);
    expect(await (await mcp(post([{ jsonrpc: "2.0", id: 1, method: "ping" }, null, { jsonrpc: "2.0", id: 2, method: "nope" }]))).json()).toMatchObject([{ result: {} }, { error: { code: -32600 } }, { error: { code: -32601 } }]);
    expect((await mcp(post({}), server({ missing: true }))).status).toBe(503);
  });
});

describe("the tools' own words", () => {
  it("names the inputs the server takes, and marks reads and sensitive actions honestly", () => {
    for (const tool of ASSISTANT_TOOLS) {
      const { inputSchema, annotations } = listed(tool) as unknown as { inputSchema: { properties?: Record<string, unknown>; required?: string[] }; annotations: Record<string, boolean> };
      const required = new Set(inputSchema.required ?? []);
      expect(Object.keys(inputSchema.properties ?? {}).map((name) => (required.has(name) ? name : `${name}?`)), tool.name).toEqual(tool.inputs);
      expect(annotations.readOnlyHint).toBe(tool.kind === "read");
      expect(annotations.openWorldHint).toBe(tool.kind === "sensitive");
      if (tool.kind === "read") expect(tool.effects).toBe("None.");
      // An action that pays, publishes or reaches someone is never open to a read-only connection.
      else expect(tool.needs).not.toBe("read");
      if (/\b(card|pay the seller|pays the seller)\b/i.test(tool.title + tool.effects) && !/releases/.test(tool.effects)) expect([tool.name, tool.needs]).toEqual([tool.name, "pay"]);
    }
    expect(toolsFor("read").every((tool) => tool.kind === "read")).toBe(true);
  });

  it("asks for a new id per action and makes the same rows from the same one", () => {
    expect(rowId(LINK, "buy_service", "r1", "order")).toBe(rowId(LINK, "buy_service", "r1", "order"));
    expect(new Set([rowId(LINK, "buy_service", "r1", "order"), rowId(LINK, "buy_service", "r1", "brief"), rowId(LINK, "buy_service", "r2", "order"), rowId("other", "buy_service", "r1", "order")]).size).toBe(4);
    expect(parseInput("buy_service", { service_id: LINK, total_cents: 7725 }).success).toBe(false);
    expect(parseInput("send_message", { order_id: LINK, message: "a\0b", request_id: "r" }).success).toBe(false);
  });

  it("turns away work that can't go through an assistant and leaves ordinary work alone", () => {
    for (const text of ["Place sports bets for me", "Daily stock picks", "Give me legal advice on my lease", "Send bulk emails to 5,000 people", "Buy followers for my page", "Diagnose patients from notes", "Bet $500 on the Lakers tonight", "NFL picks against the spread", "DraftKings lineup optimizer", "Buy 10 shares of Tesla for me", "Sell my bitcoin", "Options trading alerts", "Send 10,000 cold emails", "Send 10k texts to this list"]) expect(blockedWork(text), text).toBe(true);
    for (const text of ["Competitor research report", "Write a legal page outline from our own notes", "Summarize sports science papers", "Build a landing page for a clinic", "Cold email copy for one campaign", "Audit our trading card store", "Buy stock photos for our site", "Send 3 emails to the team", "A better onboarding flow", "The best odds and ends for a gift shop", "Pick a name for our golf app", "Alphabet flashcards for kids", "Compare pricing options, trading speed for cost"]) expect(blockedWork(text), text).toBe(false);
    expect(new ToolRefusal("X", "y").name).toBe("ToolRefusal");
  });
});

describe("the pages", () => {
  const page = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
  const asked = { assistant: "Muse", verified: false, most: "pay" as const, host: "assistant.test", cancel: BACK };
  const choices = (patch: Partial<typeof asked> | { most: AssistantAccess } = {}) => page(createElement(ConnectChoices, { asked: { ...asked, ...patch }, busy: false, email: "me@acme.test", error: null, onApprove: () => undefined, onCancel: () => undefined }));

  it("starts on read only and says who is asking, where the answer goes and what they get", () => {
    const html = choices();
    expect(html.match(/<input[^>]*checked=""[^>]*>/g)).toEqual([expect.stringContaining('value="read"')]);
    for (const words of ["Connect Muse to AgentExchange?", "me@acme.test", "hasn’t checked who runs this assistant", "assistant.test", "What it reads goes to the company that runs Muse."]) expect(html).toContain(words);
    expect(choices({ verified: true } as never)).not.toContain("hasn’t checked");
    expect(choices({ most: "write" })).not.toContain('value="pay"');
    expect(choices({ assistant: "<img src=x>" } as never)).not.toContain("<img src=x>");
  });

  it("prints every action on the help page, with its name, needs and effects", () => {
    const html = page(createElement(ConnectorPage)).replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
    for (const tool of ASSISTANT_TOOLS) for (const words of [tool.name, tool.title, tool.effects]) expect(html).toContain(words);
    expect(html).toContain(`${SITE}/mcp`);
  });

  it("lists a connection with its limit, and offers read only until it is", () => {
    const row = (access: AssistantAccess) => page(createElement(AssistantRow, { busy: false, onReadOnly: () => undefined, onRemove: () => undefined, link: { id: LINK, name: "Muse", verified: false, access, dailyLimitCents: access === "pay" ? 25_000 : 0, lastUsedAt: null, createdAt: "2026-12-22T12:00:00Z" } }));
    expect(row("pay")).toContain("up to $250 in 24 hours");
    expect(row("pay")).toContain("Make read only");
    expect(row("read")).not.toContain("Make read only");
  });

  it("keeps the sign-in request out of the site's measurement", () => {
    expect(isPixelPage("/connect")).toBe(false);
    expect(redactAnalyticsUrl(`${SITE}/sign-in?redirect=%2Fconnect%3Fstate%3Dsecret`)).toBe(`${SITE}/sign-in`);
  });
});
