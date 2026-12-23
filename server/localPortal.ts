import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { sharedReport, type Portal, type PortalRequest } from "../src/lib/portal.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
type RecordData = { ownerHash: string; portal: Portal };
type Result = { status: number; data?: Portal };
const missing = { status: 404 };
const bad = { status: 400 };
const stale = { status: 409 };

// Single local process. Synchronous compare-and-write prevents stale guest replies and competing edits.
export function portalStore(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  function load(file: string, now: number): RecordData | null {
    if (!existsSync(file)) return null;
    const record = JSON.parse(readFileSync(file, "utf8")) as RecordData;
    if (record.portal.expires > now) return record;
    unlinkSync(file);
    return null;
  }
  function cleanup(now = Date.now()) {
    for (const name of readdirSync(dir)) {
      if (/^[a-f0-9]{64}\.json$/.test(name)) load(join(dir, name), now);
    }
  }
  function dispatch(input: PortalRequest, now = Date.now()): Result {
    if (!secret(input?.guest)) return missing;
    const file = join(dir, digest(input.guest) + ".json");
    const record = load(file, now);
    function save(ownerHash: string, portal: Portal): Result {
      const temp = join(dir, randomUUID() + ".tmp");
      writeFileSync(temp, JSON.stringify({ ownerHash, portal }), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
      return { status: 200, data: portal };
    }
    if (input.action === "create") {
      if (record) return stale;
      if (!secret(input.owner) || input.guest !== digest(input.owner) || ![1, 7, 30].includes(input.days)) return bad;
      let report;
      try { report = sharedReport(input.report); } catch { return bad; }
      return save(digest("owner:" + input.owner), {
        report, expires: now + input.days * 86400000, published: now, version: 1, reply: null,
      });
    }
    if (!record) return missing;
    const { portal, ownerHash } = record;
    if (input.action === "view") return { status: 200, data: portal };
    if (input.action === "reply") {
      if (portal.reply || portal.version !== input.version) return stale;
      const { decision, note } = input;
      if ((decision !== "approved" && decision !== "changes") || typeof note !== "string" ||
          note.length > 2000 || (decision === "changes" && !note.trim())) return bad;
      return save(ownerHash, { ...portal, reply: { decision, note: note.trim(), at: now, version: portal.version } });
    }
    if (!secret(input.owner) || digest("owner:" + input.owner) !== ownerHash) return missing;
    if (input.action === "revoke") {
      unlinkSync(file);
      return { status: 200 };
    }
    if (input.action !== "update") return bad;
    if (input.version !== portal.version) return stale;
    let report;
    try { report = sharedReport(input.report); } catch { return bad; }
    if (report.client !== portal.report.client) return bad;
    return save(ownerHash, { ...portal, report, published: now, version: portal.version + 1, reply: null });
  }
  return { dispatch, cleanup };
}

export function portalHandler(store: ReturnType<typeof portalStore>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, data?: Portal) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
      res.end(JSON.stringify(data ?? {}));
    };
    const host = req.headers.host ?? "";
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) ||
        req.headers.origin !== "http://" + host || req.method !== "POST" ||
        req.headers["content-type"] !== "application/json") return reply(403);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2097152) return reply(413);
        chunks.push(chunk);
      }
      const result = store.dispatch(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      reply(result.status, result.data);
    } catch (error) {
      reply(error instanceof SyntaxError ? 400 : 500);
    }
  };
}
