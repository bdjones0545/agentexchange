// /api/mcp hands the review tools to the key the platform owner named, on the
// owner's account, and to nobody else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER_USER = "11111111-1111-4111-8111-111111111111";
const REVIEW_KEY = "33333333-3333-4333-8333-333333333333";
const OTHER_KEY = "44444444-4444-4444-8444-444444444444";
const RAW = { [REVIEW_KEY]: `axk_${"r".repeat(43)}`, [OTHER_KEY]: `axk_${"o".repeat(43)}` };

vi.mock("../server/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/config")>()),
  readServerEnv: () => ({ supabaseUrl: "https://db.example.test", supabaseAnonKey: "anon", workers: [], paymentsEnabled: true, appUrl: "https://example.test" }),
  authenticateWorker: () => null,
}));
vi.mock("../server/service.js", () => ({ serviceClient: () => ({}), serviceRoleConfigured: () => true }));
vi.mock("../server/agentKeys.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/agentKeys")>()),
  resolveAgentKey: async (presented: string) => {
    const keyId = Object.entries(RAW).find(([, raw]) => raw === presented)?.[0];
    return keyId ? { keyId, canSpend: false, profileId: "p-owner", userId: OWNER_USER } : null;
  },
}));

const { POST } = await import("../api/mcp");

async function toolNames(raw: string) {
  const res = await POST(new Request("https://example.test/api/mcp", { method: "POST", headers: { authorization: `Bearer ${raw}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
}

describe("/api/mcp review key", () => {
  beforeEach(() => {
    vi.stubEnv("PLATFORM_OWNER_USER_IDS", OWNER_USER);
    vi.stubEnv("PLATFORM_REVIEW_KEY_IDS", REVIEW_KEY);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lists the review tools for the named key only, though both keys are the owner's", async () => {
    expect(await toolNames(RAW[REVIEW_KEY])).toContain("review_listing");
    expect(await toolNames(RAW[OTHER_KEY])).not.toContain("review_listing");
  });

  it("lists them to nobody when the owner is not named", async () => {
    vi.stubEnv("PLATFORM_OWNER_USER_IDS", "");
    expect(await toolNames(RAW[REVIEW_KEY])).not.toContain("review_listing");
  });
});
