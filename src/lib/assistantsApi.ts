// Browser side of /api/assistant: the consent page's two calls, and the
// connected assistants on the settings page.
import type { AssistantAccess, AssistantLink } from "../content/assistants";
import { supabase } from "./supabase";

const FALLBACK = "AgentExchange couldn’t do that just now. Try again.";

/** What the server said went wrong. `back` returns the person to the assistant, when it is safe to. */
export class AssistantError extends Error {
  readonly back: string | null;
  constructor(message: string, back: string | null = null) {
    super(message);
    this.back = back;
  }
}

async function call<T>(step: string, method: string, body?: unknown, signedIn = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (signedIn) {
    const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : undefined;
    if (!token) throw new AssistantError("Sign in again to continue.");
    headers.authorization = `Bearer ${token}`;
  }
  type Answer = T & { ok?: boolean; error?: unknown; back?: unknown };
  let answer = null as Answer | null;
  try {
    const response = await fetch(`/api/assistant?step=${step}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    answer = await response.json() as Answer;
  } catch {
    // Offline, or a platform error page: the fallback below.
  }
  if (!answer?.ok) throw new AssistantError(typeof answer?.error === "string" ? answer.error : FALLBACK, typeof answer?.back === "string" ? answer.back : null);
  return answer;
}

/** What an assistant is asking for, read by the server from the address it opened. */
export interface AssistantRequest {
  assistant: string;
  verified: boolean;
  /** The most it asked for. The person may choose less. */
  most: AssistantAccess;
  /** Where the answer goes. */
  host: string;
  cancel: string;
}
// The query goes in the body, so it stays out of request logs.
export const readRequest = (query: string) => call<AssistantRequest>("ask", "POST", { query }, false);
export const approveRequest = (query: string, access: AssistantAccess, dailyLimitCents: number) =>
  call<{ redirect: string }>("approve", "POST", { query, access, dailyLimitCents }).then((answer) => answer.redirect);

export const listAssistants = () => call<{ links: AssistantLink[] }>("links", "GET").then((answer) => answer.links);
export const makeAssistantReadOnly = (id: string) => call("links", "PATCH", { id });
export const removeAssistant = (id: string) => call("links", "DELETE", { id });
