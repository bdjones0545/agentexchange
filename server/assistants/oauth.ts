// Letting an AI assistant (Muse, or another app that takes connectors) use
// AgentExchange for the person who runs it. It is OAuth 2.1 as the Model Context
// Protocol asks for it: the app registers, sends the person to /connect with a
// PKCE challenge, they choose what it may do, and it trades the code for a
// short-lived access token and a refresh token that changes each time it is
// used. Only hashes of codes, secrets and tokens are stored, and the steps that
// must happen together are SQL functions (migrations/20261222230000).
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ASSISTANT_ACCESS, ASSISTANT_SCOPES, DAILY_LIMITS_CENTS, scopeOf, type AssistantAccess, type AssistantLink } from "../../src/content/assistants.js";
import { resourceAddress } from "./site.js";

export const CODE_TTL_MS = 5 * 60_000;
const ACCESS_SECONDS = 3600;

type Label = "code" | "secret" | "token";
export const hashOf = (label: Label, value: string) => createHash("sha256").update(`agentexchange-assistant-${label}:${value}`).digest("hex");
const secretOf = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;
const same = (left: string, right: string) => {
  const [a, b] = [Buffer.from(left), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
};

/** A refusal in OAuth's own words (RFC 6749 5.2, RFC 7591 3.2.2), which the assistant's side reads. */
export class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
    this.name = "OAuthError";
  }
}
/** The tables aren't in this database yet, so assistants aren't switched on here. */
export class NotReady extends Error {}

type DbError = { message: string; code?: string } | null;
/** 42P01 and 42883 are Postgres's missing table and function; the PGRST codes are the API's words for the same. */
export function check(step: string, error: DbError): void {
  if (!error) return;
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code ?? "")) throw new NotReady(step);
  throw new Error(`${step}: ${error.code ?? "failed"}`);
}

export async function withinLimit(db: SupabaseClient, bucket: string, limit: number, seconds: number): Promise<boolean> {
  const { data, error } = await db.rpc("assistant_rate_hit", { p_bucket: bucket, p_limit: limit, p_seconds: seconds });
  check("assistant_rate_hit", error);
  return data === true;
}

// ── Clients: the apps ───────────────────────────────────────────────────────

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Where a client may ask for the answer to be sent: a secure address, or the same computer for an app that runs on one. */
export function redirectAllowed(value: string): boolean {
  // URL drops tabs and line breaks rather than refusing them; neither belongs in an address.
  if (/[\p{C}\s]/u.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || value.includes("#") || url.username || url.password) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
}
/** Registered addresses match exactly, except that an app on the person's own computer may use any free port (RFC 8252). */
export function redirectMatches(registered: readonly string[], asked: string): boolean {
  if (!redirectAllowed(asked)) return false;
  if (registered.includes(asked)) return true;
  const portless = (value: string) => {
    const url = new URL(value);
    if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) return null;
    url.port = "";
    return url.toString();
  };
  const wanted = portless(asked);
  return wanted !== null && registered.some((item) => portless(item) === wanted);
}

// The name goes on the consent page, so it is one short line with nothing in it that could pass for the page's own words,
// and one that claims our name or approval isn't shown at all.
const CLAIMS = /agent\W*exchange|\b(?:verified|official|approved|trusted|certified|endorsed)\b/i;
const clientName = z.string().transform((value) => value.normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim()).pipe(z.string().min(1).refine((value) => !CLAIMS.test(value)));
const Registration = z.object({
  client_name: clientName.catch("An AI assistant"),
  // Anyone may register, so what one registration can store is small.
  redirect_uris: z.array(z.string().max(2_000)).min(1).max(10).refine((list) => list.join("").length <= 2_000),
  token_endpoint_auth_method: z.enum(["none", "client_secret_basic", "client_secret_post"]).default("client_secret_basic"),
  grant_types: z.array(z.string()).optional(),
});

/** An app introduces itself (RFC 7591). It gets no access by this: a person still has to let it in. */
export async function registerClient(db: SupabaseClient, body: unknown, now = new Date()) {
  const parsed = Registration.safeParse(body);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".") || "the request");
    throw new OAuthError(parsed.error.issues.some((issue) => issue.path[0] === "redirect_uris") ? "invalid_redirect_uri" : "invalid_client_metadata", `Check ${fields.join(", ")}.`);
  }
  const input = parsed.data;
  if (!input.redirect_uris.every(redirectAllowed)) throw new OAuthError("invalid_redirect_uri", "Each redirect address must use https, or http on this computer, with no # part.");
  if (input.grant_types && !input.grant_types.includes("authorization_code")) throw new OAuthError("invalid_client_metadata", "Only the authorization_code grant, with refresh_token, is supported.");
  check("assistant_tidy", (await db.rpc("assistant_tidy")).error);
  const id = secretOf("axc_");
  const secret = input.token_endpoint_auth_method === "none" ? null : secretOf("axs_");
  const { error } = await db.from("assistant_clients").insert({
    id, name: input.client_name, redirect_uris: input.redirect_uris, auth_method: input.token_endpoint_auth_method, secret_hash: secret ? hashOf("secret", secret) : null,
  });
  check("assistant_clients", error);
  return {
    client_id: id,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_name: input.client_name,
    redirect_uris: input.redirect_uris,
    token_endpoint_auth_method: input.token_endpoint_auth_method,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: scopeOf("pay"),
  };
}

interface Client {
  id: string;
  name: string;
  redirect_uris: string[];
  auth_method: string;
  secret_hash: string | null;
  verified: boolean;
}
async function clientOf(db: SupabaseClient, id: string): Promise<Client | null> {
  if (!/^axc_[A-Za-z0-9_-]{43}$/.test(id)) return null;
  const { data, error } = await db.from("assistant_clients").select("id,name,redirect_uris,auth_method,secret_hash,verified").eq("id", id).maybeSingle();
  check("assistant_clients", error);
  return data as Client | null;
}

/** The app behind a token or revocation request: its secret in the Authorization header or the body, or none if it has none. */
async function authenticateClient(db: SupabaseClient, request: Request, form: URLSearchParams): Promise<Client> {
  const refused = () => new OAuthError("invalid_client", "The client id or secret is wrong.", 401);
  let id = form.get("client_id");
  let secret = form.get("client_secret");
  const basic = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(request.headers.get("authorization") ?? "");
  if (basic) {
    const [left, ...right] = Buffer.from(basic[1], "base64").toString("utf8").split(":");
    const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, " "));
    let named: string;
    try {
      named = decode(left);
      secret = decode(right.join(":"));
    } catch {
      throw refused();
    }
    if (id !== null && id !== named) throw refused();
    id = named;
  }
  const client = id ? await clientOf(db, id) : null;
  if (!client) throw refused();
  if (client.secret_hash === null) {
    if (secret) throw refused();
    return client;
  }
  if (!secret || !same(hashOf("secret", secret), client.secret_hash)) throw refused();
  return client;
}

// ── The person's side: what is asked for, and their yes ─────────────────────

export interface AuthorizeRequest {
  client: { id: string; name: string; verified: boolean };
  redirectUri: string;
  state: string | null;
  challenge: string;
  /** The most the app asked for. The person may allow less. */
  most: AssistantAccess;
}
/** Why the person can't be shown the choice. `back` is where to send the reason, when that address is known to be the app's own. */
export class AuthorizeRefused extends Error {
  constructor(message: string, readonly back: string | null = null) {
    super(message);
    this.name = "AuthorizeRefused";
  }
}

/** The answer in the address the assistant asked for, with who is answering (RFC 9207) so it can't be taken for another's. */
export function answerAddress(redirectUri: string, answer: Record<string, string | null>, issuer: string): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(answer)) if (value !== null) url.searchParams.set(name, value);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

/** The connector's address however a client writes it: with or without a closing slash, or the site it is on. */
function resourceIsOurs(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.search || url.hash) return false;
  const ours = new URL(resourceAddress());
  return url.origin === ours.origin && ["", ours.pathname].includes(url.pathname.replace(/\/+$/, ""));
}

/** Reads the address an assistant opened /connect with. Nothing in it is trusted until the app and its redirect are known. */
export async function readAuthorizeRequest(db: SupabaseClient, query: URLSearchParams, issuer: string): Promise<AuthorizeRequest> {
  const one = (name: string) => {
    const values = query.getAll(name);
    return values.length === 1 ? values[0] : null;
  };
  const client = await clientOf(db, one("client_id") ?? "");
  if (!client) throw new AuthorizeRefused("AgentExchange doesn’t know this app. Go back to it and start connecting again.");
  const redirectUri = one("redirect_uri") ?? (query.has("redirect_uri") || client.redirect_uris.length !== 1 ? "" : client.redirect_uris[0]);
  // An address the app didn't register could be anyone's, so the reason stays on our own page.
  if (!redirectMatches(client.redirect_uris, redirectUri)) throw new AuthorizeRefused("This app asked to be answered at an address it didn’t register. Go back to it and start connecting again.");
  const state = one("state");
  const refuse = (error: string, description: string) =>
    new AuthorizeRefused("This app asked to connect in a way AgentExchange can’t answer. Go back to it and try again.", answerAddress(redirectUri, { error, error_description: description, state }, issuer));
  if (one("response_type") !== "code") throw refuse("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = one("code_challenge");
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || one("code_challenge_method") !== "S256") throw refuse("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  if (query.getAll("resource").some((value) => !resourceIsOurs(value))) throw refuse("invalid_target", `Tokens are only issued for ${resourceAddress()}.`);
  // No scope asks for everything there is. A scope AgentExchange doesn't have is left out, not refused: the answer says what was given.
  const scopes = (one("scope") ?? "").split(/\s+/).filter(Boolean);
  const known = ASSISTANT_ACCESS.filter((level) => scopes.includes(ASSISTANT_SCOPES[level]));
  if (scopes.length && !known.length) throw refuse("invalid_scope", `Use ${Object.values(ASSISTANT_SCOPES).join(", ")}.`);
  return { client: { id: client.id, name: client.name, verified: client.verified }, redirectUri, state, challenge, most: scopes.length ? known[known.length - 1] : "pay" };
}

export const limitAllowed = (access: AssistantAccess, cents: unknown): cents is number =>
  access === "pay" ? (DAILY_LIMITS_CENTS as readonly unknown[]).includes(cents) : cents === 0;

/** The person said yes: a code the assistant can trade once, within a few minutes. */
export async function issueCode(db: SupabaseClient, userId: string, asked: AuthorizeRequest, choice: { access: AssistantAccess; dailyLimitCents: number }, now = new Date()): Promise<string> {
  if (ASSISTANT_ACCESS.indexOf(choice.access) > ASSISTANT_ACCESS.indexOf(asked.most) || !limitAllowed(choice.access, choice.dailyLimitCents)) throw new OAuthError("invalid_request", "That choice isn’t one of the ones offered.");
  const code = secretOf("axd_");
  const { error } = await db.from("assistant_codes").insert({
    code_hash: hashOf("code", code), client_id: asked.client.id, user_id: userId, access: choice.access, daily_limit_cents: choice.dailyLimitCents,
    redirect_uri: asked.redirectUri, code_challenge: asked.challenge, expires_at: new Date(now.getTime() + CODE_TTL_MS).toISOString(),
  });
  check("assistant_codes", error);
  return code;
}

// ── Tokens ──────────────────────────────────────────────────────────────────

const CLOSED: Record<string, string> = {
  code: "This code was already used, ran out, or belongs to another app.",
  verifier: "The code_verifier doesn’t match.",
  redirect: "The redirect_uri isn’t the one the code was asked for with.",
  ended: "This connection has ended. Connect again.",
  reused: "This refresh token was already used, so the connection was closed. Connect again.",
};

/** The token endpoint (RFC 6749 3.2): a code for a new connection, or a refresh token for the next pair. */
export async function exchange(db: SupabaseClient, request: Request, form: URLSearchParams) {
  const client = await authenticateClient(db, request, form);
  if (form.getAll("resource").some((value) => !resourceIsOurs(value))) throw new OAuthError("invalid_target", `Tokens are only issued for ${resourceAddress()}.`);
  const grant = form.get("grant_type");
  const access = secretOf("axo_");
  const refresh = secretOf("axr_");
  const fresh = { p_client: client.id, p_access: hashOf("token", access), p_refresh: hashOf("token", refresh) };
  let answer: { data: unknown; error: DbError };
  if (grant === "authorization_code") {
    const verifier = form.get("code_verifier") ?? "";
    // A verifier that can't be right still uses the code up, as a wrong one does.
    const challenge = /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ? createHash("sha256").update(verifier).digest("base64url") : "";
    answer = await db.rpc("assistant_trade_code", { p_code: hashOf("code", form.get("code") ?? ""), p_challenge: challenge, p_redirect: form.get("redirect_uri"), ...fresh });
  } else if (grant === "refresh_token") {
    answer = await db.rpc("assistant_trade_refresh", { p_token: hashOf("token", form.get("refresh_token") ?? ""), ...fresh });
  } else {
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  check("assistant_trade", answer.error);
  const outcome = answer.data as { access?: AssistantAccess; closed?: string } | null;
  if (!outcome?.access) throw new OAuthError("invalid_grant", CLOSED[outcome?.closed ?? ""] ?? CLOSED.ended);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: scopeOf(outcome.access) };
}

/** The assistant signs itself out (RFC 7009): either token ends the whole connection. A token it doesn't own is no error. */
export async function revokeToken(db: SupabaseClient, request: Request, form: URLSearchParams): Promise<void> {
  const client = await authenticateClient(db, request, form);
  const { data, error } = await db.from("assistant_tokens").select("link_id").eq("token_hash", hashOf("token", form.get("token") ?? "")).maybeSingle();
  check("assistant_tokens", error);
  if (!data) return;
  check("assistant_links", (await db.from("assistant_links").delete().eq("id", data.link_id).eq("client_id", client.id)).error);
}

// ── Connections ─────────────────────────────────────────────────────────────

export interface AssistantSession {
  linkId: string;
  userId: string;
  profileId: string;
  access: AssistantAccess;
  dailyLimitCents: number;
  assistant: string;
}

/** Who an access token acts for, read from the database on every request. Null when it is not one of ours, ran out or was removed. */
export async function sessionOfToken(db: SupabaseClient, header: string | null): Promise<AssistantSession | null> {
  const match = /^Bearer (axo_[A-Za-z0-9_-]{43})$/i.exec(header ?? "");
  if (!match) return null;
  const { data, error } = await db.rpc("assistant_resolve_token", { p_token: hashOf("token", match[1]) });
  check("assistant_resolve_token", error);
  return (data as AssistantSession | null) ?? null;
}

type LinkRow = { id: string; access: AssistantAccess; daily_limit_cents: number; last_used_at: string | null; created_at: string; client_id: string };
/** The person's own connected assistants, newest first. Ones whose last refresh token ran out are left out. */
export async function listLinks(db: SupabaseClient, userId: string, now = new Date()): Promise<AssistantLink[]> {
  const { data, error } = await db.from("assistant_links").select("id,access,daily_limit_cents,last_used_at,created_at,client_id").eq("user_id", userId).order("created_at", { ascending: false });
  check("assistant_links", error);
  const rows = (data ?? []) as LinkRow[];
  if (!rows.length) return [];
  const [clients, live] = await Promise.all([
    db.from("assistant_clients").select("id,name,verified").in("id", [...new Set(rows.map((row) => row.client_id))]),
    db.from("assistant_tokens").select("link_id").in("link_id", rows.map((row) => row.id)).eq("kind", "refresh").gte("expires_at", now.toISOString()),
  ]);
  check("assistant_clients", clients.error);
  check("assistant_tokens", live.error);
  const byId = new Map(((clients.data ?? []) as Array<{ id: string; name: string; verified: boolean }>).map((client) => [client.id, client]));
  const alive = new Set(((live.data ?? []) as Array<{ link_id: string }>).map((token) => token.link_id));
  return rows.filter((row) => alive.has(row.id)).map((row) => ({
    id: row.id, name: byId.get(row.client_id)?.name ?? "An AI assistant", verified: byId.get(row.client_id)?.verified ?? false,
    access: row.access, dailyLimitCents: row.daily_limit_cents, lastUsedAt: row.last_used_at, createdAt: row.created_at,
  }));
}
/** Allowing less takes effect on the next request. Allowing more is the assistant's to ask for, on the consent page. */
export async function makeReadOnly(db: SupabaseClient, userId: string, linkId: string): Promise<boolean> {
  const { data, error } = await db.from("assistant_links").update({ access: "read", daily_limit_cents: 0, updated_at: new Date().toISOString() }).eq("id", linkId).eq("user_id", userId).select("id");
  check("assistant_links", error);
  return (data ?? []).length > 0;
}
export async function removeLink(db: SupabaseClient, userId: string, linkId: string): Promise<boolean> {
  const { data, error } = await db.from("assistant_links").delete().eq("id", linkId).eq("user_id", userId).select("id");
  check("assistant_links", error);
  return (data ?? []).length > 0;
}
