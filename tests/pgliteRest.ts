// The real supabase-js client over the real schema, with no network: a small
// stand-in for Supabase's data API that runs each request on an in-process
// PostgreSQL (PGlite) as the caller's role, so grants, row policies, triggers
// and functions decide as they do live. It supports the requests the server
// makes and fails loudly on any other.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

interface Pg {
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  transaction<T>(work: (tx: Pg) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
type Role = "anon" | "authenticated" | "service_role";

/** Set by CI's fresh-schema job, which installs PGlite in tests/grant-runtime. */
export const PGLITE = process.env.PGLITE_MODULE;

export async function freshSchema(): Promise<Pg> {
  const { PGlite } = (await import(/* @vite-ignore */ PGLITE!)) as { PGlite: new () => Pg };
  const pg = new PGlite();
  await pg.exec(`create schema auth;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}', banned_until timestamptz, deleted_at timestamptz);
create role anon; create role authenticated; create role service_role bypassrls;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;`);
  await pg.exec(readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8").replace('create extension if not exists "pgcrypto";', ""));
  return pg;
}

const lit = (value: unknown) => (value === null ? "null" : `'${String(value).replace(/'/g, "''")}'`);
const name = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error(`pgliteRest: unsupported name ${value}`);
  return `"${value}"`;
};
const columns = (value: string | null) => (!value || value === "*" ? "*" : value.split(",").map((part) => name(part.trim())).join(","));
const unquote = (value: string) => value.replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1");
const list = (value: string) => (value.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map(unquote);

function condition(column: string, expression: string): string {
  const [, not, op, value] = /^(not\.)?([a-z]+)\.(.*)$/s.exec(expression) ?? [];
  // "a->b" reads one key of a json column.
  const [base, key] = column.split("->");
  const col = key ? `${name(base)}->${lit(key)}` : name(column);
  const plain: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  let sql: string;
  if (plain[op]) sql = `${col} ${plain[op]} ${lit(value)}`;
  else if (op === "in") sql = list(value).length ? `${col} in (${list(value).map(lit).join(",")})` : "false";
  else if (op === "is") sql = `${col} is ${value === "null" ? "null" : value === "true" ? "true" : "false"}`;
  else if (op === "ilike" || op === "like") sql = `${col} ${op} ${lit(value.replace(/\*/g, "%"))}`;
  else throw new Error(`pgliteRest: unsupported filter ${column}=${expression}`);
  return not ? `not (${sql})` : sql;
}

async function answer(tx: Pg, request: Request): Promise<unknown> {
  const url = new URL(request.url);
  const path = url.pathname.replace("/rest/v1/", "");
  const params = url.searchParams;
  const body = ["GET", "HEAD", "DELETE"].includes(request.method) ? null : JSON.parse((await request.text()) || "null") as Record<string, unknown> | Record<string, unknown>[] | null;
  const prefer = request.headers.get("prefer") ?? "";
  if (path.startsWith("rpc/")) {
    const args = Object.entries((body ?? {}) as Record<string, unknown>).map(([key, value]) => `${name(key)} => ${value !== null && typeof value === "object" && !Array.isArray(value) ? `${lit(JSON.stringify(value))}::jsonb` : Array.isArray(value) ? lit(`{${value.map((item) => JSON.stringify(String(item))).join(",")}}`) : lit(value)}`);
    const fn = path.slice(4);
    const meta = await tx.query<{ set: boolean; type: string }>(`select proretset as set, prorettype::regtype::text as type from pg_proc where pronamespace = 'public'::regnamespace and proname = ${lit(fn)}`);
    if (!meta.rows.length) throw Object.assign(new Error(`no function ${fn}`), { code: "PGRST202" });
    const { set, type } = meta.rows[0];
    if (type === "void") {
      await tx.query(`select public.${name(fn)}(${args.join(",")})`);
      return null;
    }
    const sql = set ? `select coalesce(json_agg(r), '[]')::text as out from public.${name(fn)}(${args.join(",")}) r` : `select to_json(public.${name(fn)}(${args.join(",")}))::text as out`;
    return JSON.parse((await tx.query<{ out: string | null }>(sql)).rows[0].out ?? "null");
  }
  const table = `public.${name(path)}`;
  const where: string[] = [];
  for (const [key, value] of params) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(key)) continue;
    if (key === "or") where.push(`(${value.slice(1, -1).split(",").map((term) => condition(term.slice(0, term.indexOf(".")), term.slice(term.indexOf(".") + 1))).join(" or ")})`);
    else where.push(condition(key, value));
  }
  if (/count=/.test(prefer) && (request.method !== "HEAD" || !prefer.includes("count=exact") || params.has("limit") || params.has("offset"))) throw new Error("pgliteRest: unsupported count");
  const filter = where.length ? ` where ${where.join(" and ")}` : "";
  const cols = columns(params.get("select"));
  if (request.method === "GET" || request.method === "HEAD") {
    const order = params.get("order") ? ` order by ${params.get("order")!.split(",").map((part) => { const [col, ...how] = part.split("."); return `${name(col)}${how.includes("desc") ? " desc" : ""}${how.includes("nullslast") ? " nulls last" : ""}`; }).join(",")}` : "";
    const window = `${params.get("limit") ? ` limit ${Number(params.get("limit"))}` : ""}${params.get("offset") ? ` offset ${Number(params.get("offset"))}` : ""}`;
    return JSON.parse((await tx.query<{ out: string }>(`select coalesce(json_agg(r), '[]')::text as out from (select ${cols} from ${table}${filter}${order}${window}) r`)).rows[0].out);
  }
  let sql: string;
  if (request.method === "POST") {
    const rows = Array.isArray(body) ? body : [body!];
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].map(name).join(",");
    const conflict = params.get("on_conflict");
    const upsert = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
    sql = `insert into ${table} (${keys}) select ${keys} from json_populate_recordset(null::${table}, ${lit(JSON.stringify(rows))})`;
    if (upsert) sql += ` on conflict ${conflict ? `(${conflict.split(",").map(name).join(",")})` : ""} do ${upsert === "ignore" ? "nothing" : `update set ${keys.split(",").map((key) => `${key} = excluded.${key}`).join(",")}`}`;
  } else if (request.method === "PATCH") {
    const keys = Object.keys(body as Record<string, unknown>).map(name);
    sql = `update ${table} set ${keys.map((key) => `${key} = (select ${key} from json_populate_record(null::${table}, ${lit(JSON.stringify(body))}))`).join(",")}${filter}`;
  } else if (request.method === "DELETE") sql = `delete from ${table}${filter}`;
  else throw new Error(`pgliteRest: unsupported ${request.method}`);
  if (!prefer.includes("return=representation")) {
    await tx.query(sql);
    return undefined;
  }
  return (await tx.query<{ r: unknown }>(`with r as (${sql} returning ${cols}) select to_json(r) as r from r`)).rows.map((row) => row.r);
}

/** A supabase-js client whose requests run as `role`, for the signed-in `userId`. */
export function restClient(pg: Pg, role: Role, userId = ""): SupabaseClient {
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const single = (request.headers.get("accept") ?? "").includes("vnd.pgrst.object");
    try {
      const value = await pg.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true), set_config('request.jwt.claim.role', $3, true)", [userId, JSON.stringify({ sub: userId || undefined, role }), role]);
        await tx.exec(`set local role ${role}`);
        return answer(tx, request);
      });
      if (value === undefined) return new Response(null, { status: request.method === "POST" ? 201 : 204 });
      if (request.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${(value as unknown[]).length}` } });
      if (single && Array.isArray(value)) return value.length === 1 ? Response.json(value[0]) : Response.json({ code: "PGRST116", message: "not one row", details: `The result contains ${value.length} rows`, hint: null }, { status: 406 });
      return Response.json(value);
    } catch (error) {
      const e = error as { code?: string; message: string };
      if (!e.code) throw error;
      return Response.json({ code: e.code, message: e.message, details: null, hint: null }, { status: e.code === "23505" ? 409 : 400 });
    }
  };
  return createClient("http://data.test", "key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetch as typeof globalThis.fetch } });
}
