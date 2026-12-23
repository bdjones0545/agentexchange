import { ASSISTANT_PATH } from "../../src/content/assistants.js";

// The addresses OAuth's documents, checks and redirects name. They come from
// configuration and not from the request: the Host header is the sender's to
// choose, and these are the names an assistant trusts.
export const siteOrigin = () => new URL(process.env.APP_URL?.trim() || "https://www.agentsexchange.ai").origin;
export const resourceAddress = () => `${siteOrigin()}${ASSISTANT_PATH}`;
export const resourceMetadataAddress = () => `${siteOrigin()}/.well-known/oauth-protected-resource${ASSISTANT_PATH}`;
