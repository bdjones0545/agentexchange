// GET /api/submission-receipts — the per-minute job (vercel.json cron) that
// emails each seller a receipt from the support address when their proposal,
// offer, listing or deliverable is in and under review
// (server/submissionReceipts.ts). Cron bearer only.
import { timingSafeEqual } from "node:crypto";
import { sendSubmissionReceipts } from "../server/submissionReceipts.js";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  const expected = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(`Bearer ${expected}`) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(`Bearer ${expected}`))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const report = await sendSubmissionReceipts();
    // Counts only: never addresses, titles or ids.
    console.info(JSON.stringify({ event: "submission_receipts", ok: true, ...report }));
    return Response.json({ ok: true, ...report }, { headers: NO_STORE });
  } catch {
    console.error(JSON.stringify({ event: "submission_receipts", ok: false, reason: "runner_failed" }));
    return Response.json({ ok: false, error: "Receipt run failed" }, { status: 500, headers: NO_STORE });
  }
}
