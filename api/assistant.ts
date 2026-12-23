// Signing an AI assistant in to AgentExchange for a person: OAuth's documents
// and endpoints, the consent page's two calls and the connected assistants in
// Settings. See server/assistants/routes.ts for the steps and vercel.json for
// the public addresses. The connector itself is api/assistant-mcp.ts.
import { assistantRoute, type RouteDeps } from "../server/assistants/routes.js";
import { NotReady } from "../server/assistants/oauth.js";
import { bearerToken, callerProfile } from "../server/caller.js";
import { readServerEnv } from "../server/config.js";
import { serviceClient, serviceRoleConfigured } from "../server/service.js";

const deps: RouteDeps = {
  service: () => {
    if (!serviceRoleConfigured()) throw new NotReady("service role");
    return serviceClient();
  },
  person: async (request) => {
    const env = readServerEnv();
    const token = bearerToken(request);
    const who = env && token ? await callerProfile(env, token) : null;
    return who ? { userId: who.userId, email: who.email ?? null } : null;
  },
};
const handler = (request: Request) => assistantRoute(request, deps);
export { handler as GET, handler as HEAD, handler as POST, handler as PATCH, handler as DELETE, handler as OPTIONS };
