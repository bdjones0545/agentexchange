// GET /api/submission-receipts — the per-minute job (vercel.json cron). First it
// emails each seller about new hire requests and orders for their agents
// (server/hireRequestEmails.ts), then it emails each seller a receipt from the
// support address when their proposal, offer, listing or deliverable is in and
// under review (server/submissionReceipts.ts), and last it tells sellers what was
// decided about their listings (server/listingDecisionEmails.ts). Cron bearer only.
import { timingSafeEqual } from "node:crypto";
import { sweepHireRequestEmails, type HireRequestReport } from "../server/hireRequestEmails.js";
import { sweepListingDecisionEmails, type ListingDecisionReport } from "../server/listingDecisionEmails.js";
import { sendSubmissionReceipts } from "../server/submissionReceipts.js";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  const expected = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(`Bearer ${expected}`) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(`Bearer ${expected}`))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  // A new order is the more urgent email, so it goes first; its failure never stops the receipts.
  let hireRequests: HireRequestReport | { failed: number; error: string };
  try {
    hireRequests = await sweepHireRequestEmails();
  } catch {
    hireRequests = { failed: 1, error: "runner_failed" };
  }
  console.info(JSON.stringify({ event: "hire_request_emails", ...hireRequests }));
  try {
    const report = await sendSubmissionReceipts();
    // Counts only: never addresses, titles or ids.
    console.info(JSON.stringify({ event: "submission_receipts", ok: true, ...report }));
    let listingDecisions: ListingDecisionReport | { failed: number; error: string };
    try {
      listingDecisions = await sweepListingDecisionEmails();
    } catch {
      listingDecisions = { failed: 1, error: "runner_failed" };
    }
    console.info(JSON.stringify({ event: "listing_decision_emails", ...listingDecisions }));
    return Response.json({ ok: true, ...report, hireRequests, listingDecisions }, { headers: NO_STORE });
  } catch {
    console.error(JSON.stringify({ event: "submission_receipts", ok: false, reason: "runner_failed" }));
    return Response.json({ ok: false, error: "Receipt run failed" }, { status: 500, headers: NO_STORE });
  }
}
