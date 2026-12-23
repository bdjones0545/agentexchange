// Every address of an assistant's sign-in except /mcp itself, so one function
// serves them (api/assistant.ts). vercel.json sends each public address to a
// step. The first group is for the assistant's servers; the second is for the
// person's own browser, signed in, and answers no other site.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ASSISTANT_ACCESS, ASSISTANT_CONSENT_PATH, ASSISTANT_HELP_PATH, ASSISTANT_SCOPES } from "../../src/content/assistants.js";
import { bucketOf, callerKey, formOf, limit, logFault, oauthError, open, preflight, RateLimited, textOf } from "./http.js";
import { answerAddress, AuthorizeRefused, exchange, issueCode, limitAllowed, listLinks, makeReadOnly, NotReady, OAuthError, readAuthorizeRequest, registerClient, removeLink, revokeToken, withinLimit } from "./oauth.js";
import { resourceAddress, siteOrigin } from "./site.js";

const DAY = 86_400;
const AUTH_METHODS = ["none", "client_secret_basic", "client_secret_post"];

/**
 * Proof for Meta that the connector's address is ours: its platform makes up a
 * code and fetches it back from /.well-known/muse-challenge/<code>, which must
 * answer 200 with only this text. A code is public. Add the one Meta gives when
 * the connector is submitted, and drop the one before it.
 */
const MUSE_CODES: string[] = [];

export interface RouteDeps {
  service: () => SupabaseClient;
  /** The person signed in on this site, from their own session. */
  person: (request: Request) => Promise<{ userId: string; email: string | null } | null>;
}

const discovery = (body: unknown) => open(Response.json(body), "public, max-age=300");
export const protectedResource = () => ({
  resource: resourceAddress(), resource_name: "AgentExchange", authorization_servers: [siteOrigin()], scopes_supported: Object.values(ASSISTANT_SCOPES),
  bearer_methods_supported: ["header"], resource_documentation: `${siteOrigin()}${ASSISTANT_HELP_PATH}`, resource_policy_uri: `${siteOrigin()}/privacy`, resource_tos_uri: `${siteOrigin()}/terms`,
});
export const authorizationServer = () => ({
  issuer: siteOrigin(), authorization_endpoint: `${siteOrigin()}${ASSISTANT_CONSENT_PATH}`, token_endpoint: `${siteOrigin()}/oauth/token`, registration_endpoint: `${siteOrigin()}/oauth/register`, revocation_endpoint: `${siteOrigin()}/oauth/revoke`,
  scopes_supported: Object.values(ASSISTANT_SCOPES), response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: AUTH_METHODS, revocation_endpoint_auth_methods_supported: AUTH_METHODS, code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true, service_documentation: `${siteOrigin()}${ASSISTANT_HELP_PATH}`,
});

const only = (request: Request, methods: string[], run: () => Promise<Response> | Response) =>
  methods.includes(request.method) ? run() : open(new Response(null, { status: 405, headers: { allow: methods.join(", ") } }));

// ── The person's browser ────────────────────────────────────────────────────

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const Ask = z.object({ query: z.string().max(10_000) });
const Approve = Ask.extend({ access: z.enum(ASSISTANT_ACCESS), dailyLimitCents: z.number().int().min(0) });
const Change = z.object({ id: z.uuid() });

async function bodyOf<T>(request: Request, shape: z.ZodType<T>): Promise<T> {
  let value: unknown;
  try {
    value = JSON.parse(await textOf(request, 20_000));
  } catch {
    value = null;
  }
  const parsed = shape.safeParse(value);
  if (!parsed.success) throw new OAuthError("invalid_request", "That request isn’t complete. Reload the page and try again.");
  return parsed.data;
}

function personError(error: unknown): Response {
  if (error instanceof AuthorizeRefused) return json({ ok: false, error: error.message, back: error.back }, 400);
  if (error instanceof OAuthError) return json({ ok: false, error: error.message }, error.status);
  if (error instanceof RateLimited) return json({ ok: false, error: "That’s a lot of tries. Wait a minute, then try again." }, 429);
  if (error instanceof NotReady) return json({ ok: false, error: "Connecting an assistant isn’t switched on yet. Try again later." }, 503);
  logFault("assistant_settings", error);
  return json({ ok: false, error: "AgentExchange couldn’t do that just now. Try again." }, 500);
}

async function browserStep(step: string, request: Request, deps: RouteDeps): Promise<Response> {
  try {
    const db = deps.service();
    if (step === "ask") {
      // What the assistant asked for, in words for the consent page. It holds nothing private, so it works before sign-in.
      if (request.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);
      await limit(db, "ask", callerKey(request), 120);
      const asked = await readAuthorizeRequest(db, new URLSearchParams((await bodyOf(request, Ask)).query), siteOrigin());
      const host = new URL(asked.redirectUri).hostname;
      return json({
        ok: true, assistant: asked.client.name, verified: asked.client.verified, most: asked.most,
        host: ["localhost", "127.0.0.1", "[::1]"].includes(host) ? "an app on this computer" : host,
        cancel: answerAddress(asked.redirectUri, { error: "access_denied", error_description: "The person chose not to connect.", state: asked.state }, siteOrigin()),
      });
    }
    const person = await deps.person(request);
    if (!person) return json({ ok: false, error: "Sign in again to continue." }, 401);
    if (step === "approve") {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);
      await limit(db, "approve", person.userId, 20);
      const input = await bodyOf(request, Approve);
      const asked = await readAuthorizeRequest(db, new URLSearchParams(input.query), siteOrigin());
      if (!limitAllowed(input.access, input.dailyLimitCents)) throw new OAuthError("invalid_request", "Choose one of the daily limits shown.");
      const code = await issueCode(db, person.userId, asked, input);
      return json({ ok: true, redirect: answerAddress(asked.redirectUri, { code, state: asked.state }, siteOrigin()) });
    }
    // Connected assistants, on the settings page.
    if (request.method === "GET") return json({ ok: true, links: await listLinks(db, person.userId) });
    await limit(db, "links", person.userId, 60);
    const { id } = await bodyOf(request, Change);
    if (request.method === "PATCH") return (await makeReadOnly(db, person.userId, id)) ? json({ ok: true }) : json({ ok: false, error: "That assistant is no longer connected." }, 404);
    if (request.method === "DELETE") {
      await removeLink(db, person.userId, id);
      return json({ ok: true });
    }
    return json({ ok: false, error: "Use GET, PATCH or DELETE." }, 405);
  } catch (error) {
    return personError(error);
  }
}

// ── All of them ─────────────────────────────────────────────────────────────

export async function assistantRoute(request: Request, deps: RouteDeps): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const step = params.get("step") ?? "";
  if (["ask", "approve", "links"].includes(step)) return browserStep(step, request, deps);
  if (request.method === "OPTIONS") return preflight("GET, POST");
  try {
    switch (step) {
      case "resource": return only(request, ["GET", "HEAD"], () => discovery(protectedResource()));
      case "server": return only(request, ["GET", "HEAD"], () => discovery(authorizationServer()));
      case "muse-challenge": {
        const code = MUSE_CODES.find((item) => item === params.get("token"));
        const headers = { "content-type": "text/plain; charset=utf-8", "cache-control": code ? "public, max-age=300" : "no-store" };
        return code ? new Response(`muse-challenge=${code}`, { headers }) : new Response("Not found", { status: 404, headers });
      }
      case "register": return await only(request, ["POST"], async () => {
        const db = deps.service();
        const from = callerKey(request);
        await limit(db, "register", from, 30);
        await limit(db, "register-day", from, 2_000, DAY);
        let body: unknown;
        try {
          body = JSON.parse(await textOf(request, 20_000));
        } catch (error) {
          if (error instanceof OAuthError) throw error;
          throw new OAuthError("invalid_client_metadata", "Send JSON.");
        }
        const client = await registerClient(db, body);
        // A lot of new apps in a day is worth a look. Refusing here instead would let anyone stop everyone from connecting.
        if (!(await withinLimit(db, bucketOf("register-all", "everyone"), 2_000, DAY).catch(() => true))) console.error(JSON.stringify({ event: "assistant_registrations_high", ok: false }));
        return open(Response.json(client, { status: 201 }));
      });
      case "token": return await only(request, ["POST"], async () => {
        const db = deps.service();
        await limit(db, "token", callerKey(request), 600);
        return open(Response.json(await exchange(db, request, await formOf(request)), { headers: { pragma: "no-cache" } }));
      });
      case "revoke": return await only(request, ["POST"], async () => {
        const db = deps.service();
        await limit(db, "revoke", callerKey(request), 300);
        await revokeToken(db, request, await formOf(request));
        return open(new Response(null, { status: 200 }));
      });
      default: return open(Response.json({ error: "not_found" }, { status: 404 }));
    }
  } catch (error) {
    return oauthError(error);
  }
}
