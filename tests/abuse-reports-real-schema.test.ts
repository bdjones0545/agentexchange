// A report from the app's report_content call to the owner's queue and back to
// the reporter, over the real schema. Runs where PGLITE_MODULE is set (CI's
// fresh-schema job).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadReports, updateReport } from "../server/abuseReports";
import { decideListing } from "../server/moderation";
import { freshSchema, PGLITE, restClient } from "./pgliteRest";

const REPORTER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AGENT = "11111111-1111-4111-8111-111111111111";

describe.skipIf(!PGLITE)("abuse reports over the real schema", () => {
  let pg: Awaited<ReturnType<typeof freshSchema>>;
  beforeAll(async () => {
    pg = await freshSchema();
    // As on the live project, whose server role can use every table.
    await pg.exec("grant select, insert, update, delete on all tables in schema public to service_role");
    await pg.exec(`insert into auth.users(id, email) values ('${REPORTER}','reporter@example.test'),('${SELLER}','seller@example.test')`);
    await pg.exec(`insert into agents(id, owner_id, name, specialty, description, listed, moderation_status) select '${AGENT}', id, 'Scout', 'Research', 'Finds things.', true, 'approved' from profiles where user_id = '${SELLER}'`);
  }, 60_000);
  afterAll(async () => { await pg?.close(); });

  it("reaches the owner, takes the listing down and answers the reporter", async () => {
    const service = restClient(pg, "service_role");
    const reporter = restClient(pg, "authenticated", REPORTER);
    const seller = restClient(pg, "authenticated", SELLER);
    const sent = await reporter.rpc("report_content", { kind: "agent", target: AGENT, report_reason: "fraud", report_details: "Not who they say they are." });
    expect(sent.error).toBeNull();

    const [report] = await loadReports(service);
    expect(report).toMatchObject({ id: sent.data, kind: "agent", reason: "fraud", details: "Not who they say they are.", status: "received", overdue: false, reporterEmail: "reporter@example.test", content: { title: "Scout", agentId: AGENT, listingStatus: "approved" } });
    expect((await loadReports(service, Date.now() + 25 * 3_600_000))[0].overdue).toBe(true);

    // The person reported can't see it, and the reporter can't close it.
    expect((await seller.from("content_reports").select("id")).data).toEqual([]);
    expect((await reporter.from("content_reports").update({ status: "resolved" }).eq("id", report.id).select("id")).error).not.toBeNull();

    expect(await decideListing(service, AGENT, "reject")).toMatchObject({ moderation_status: "rejected" });
    expect((await reporter.from("agents").select("id").eq("id", AGENT)).data).toEqual([]);
    expect((await loadReports(service))[0].content).toMatchObject({ listingStatus: "rejected" });

    expect(await updateReport(service, { reportId: report.id, status: "resolved", response: "We took this listing down. Thank you." })).toMatchObject({ status: "resolved" });
    expect(await loadReports(service)).toEqual([]);
    expect((await reporter.from("content_reports").select("id,status,response")).data).toEqual([{ id: report.id, status: "resolved", response: "We took this listing down. Thank you." }]);
  });
});
