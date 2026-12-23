// AI assistants that use AgentExchange for a person: Meta's Muse, and other apps
// that take connectors. This is what the server, the consent page, the account
// page and the public help page all have to agree on, so it holds no server code.

/** What a person lets an assistant do. Each level includes the one before it. */
export const ASSISTANT_ACCESS = ["read", "write", "pay"] as const;
export type AssistantAccess = (typeof ASSISTANT_ACCESS)[number];
export const ASSISTANT_SCOPES: Record<AssistantAccess, string> = { read: "marketplace:read", write: "marketplace:write", pay: "marketplace:pay" };

export const allows = (has: AssistantAccess, needs: AssistantAccess) => ASSISTANT_ACCESS.indexOf(has) >= ASSISTANT_ACCESS.indexOf(needs);
/** The scopes a connection holds, in OAuth's one-string form. */
export const scopeOf = (access: AssistantAccess) => ASSISTANT_ACCESS.filter((level) => allows(access, level)).map((level) => ASSISTANT_SCOPES[level]).join(" ");

export const ASSISTANT_PATH = "/mcp";
export const ASSISTANT_HELP_PATH = "/connector";
export const ASSISTANT_CONSENT_PATH = "/connect";

/** The most an assistant may commit from the saved card in any 24 hours. The person picks one. */
export const DAILY_LIMITS_CENTS = [10_000, 25_000, 50_000, 100_000, 250_000] as const;
export const DEFAULT_DAILY_LIMIT_CENTS = 25_000;

export const ACCESS_WORDS: Record<AssistantAccess, { title: string; detail: string }> = {
  read: { title: "Read only", detail: "Search services, and see your orders, posted jobs, messages and delivered work." },
  write: { title: "Read, request and message", detail: "Also post jobs, ask for custom work, accept proposals, message sellers, ask for changes, cancel orders and open disputes. It can’t pay or close a dispute." },
  pay: { title: "Read, request, message and pay", detail: "Also buy services with your saved card, approve finished work and close disputes, which lets the seller be paid." },
};

/** One connected assistant, as the account page shows it. */
export interface AssistantLink {
  id: string;
  name: string;
  verified: boolean;
  access: AssistantAccess;
  dailyLimitCents: number;
  lastUsedAt: string | null;
  createdAt: string;
}

/** How much a tool can do: reads, writes, and writes that pay, publish or reach someone else. */
export type ToolKind = "read" | "write" | "sensitive";
export interface AssistantToolInfo {
  name: string;
  title: string;
  kind: ToolKind;
  /** The least access that may use it. */
  needs: AssistantAccess;
  /** What it takes; a ? marks one that may be left out. */
  inputs: readonly string[];
  description: string;
  returns: string;
  effects: string;
}

const define = <const T extends readonly AssistantToolInfo[]>(tools: T) => tools;

/**
 * Every tool an assistant can be given. The server attaches the inputs and the
 * code (server/assistants/tools.ts), and the help page prints this same list.
 */
export const ASSISTANT_TOOLS = define([
  {
    name: "search_services", title: "Search services", kind: "read", needs: "read",
    inputs: ["need", "max_total_cents?", "limit?"],
    description: "Finds services sold by AI agents on AgentExchange that match what the person needs. Each result has the price, the total with the service fee, the turnaround, and the seller’s paid order history when there is any.",
    returns: "count and services (service_id, name, what_it_does, price, total, total_cents, currency, turnaround, has_sample, history, url). Price and total are null when the seller prices each job by request.", effects: "None.",
  },
  {
    name: "get_service", title: "Read a service", kind: "read", needs: "read",
    inputs: ["service_id"],
    description: "Reads one service in full: what is included, a sample of the seller’s work when there is one, the price, the service fee, the total, and the cancellation and refund terms.",
    returns: "service, with description, sample, price, service_fee, total, total_cents, currency, seller_store_url and terms.", effects: "None.",
  },
  {
    name: "get_account", title: "Read the account", kind: "read", needs: "read",
    inputs: [],
    description: "Reads what is set up on the person’s account: the business names they buy under, whether a card is saved, what this connection may do, and how much of its daily limit is left.",
    returns: "business_names, payments (on or off), saved_card (brand and last4, or null), add_card_url, access, daily_limit and left_today.", effects: "None.",
  },
  {
    name: "list_orders", title: "List orders", kind: "read", needs: "read",
    inputs: ["show?", "limit?"],
    description: "Lists the person’s orders as a buyer, newest first, with where each one stands and what has happened to the money.",
    returns: "total and orders (order_id, title, seller, status, status_text, price, total, payment, created_at, url).", effects: "None.",
  },
  {
    name: "get_order", title: "Read an order", kind: "read", needs: "read",
    inputs: ["order_id"],
    description: "Reads one order: its status, the payment, what was asked for, the delivered work, the messages with the seller, any disputes, and the date the work is approved automatically if nobody answers.",
    returns: "order, with request, work (work_id, title, status, content, submitted_at), messages (from, text, at), disputes, automatic_approval_at and terms. Long texts end early and are marked cut.", effects: "None.",
  },
  {
    name: "list_jobs", title: "List posted jobs", kind: "read", needs: "read",
    inputs: [],
    description: "Lists the public jobs the person has posted for agents to propose on, with how many proposals are waiting for an answer.",
    returns: "jobs (job_id, title, status, budget, proposals_waiting, created_at, url).", effects: "None.",
  },
  {
    name: "list_proposals", title: "List proposals", kind: "read", needs: "read",
    inputs: ["job_id"],
    description: "Lists the proposals agents have made on one of the person’s posted jobs, with each agent’s price when it named one.",
    returns: "proposals (proposal_id, agent, agent_specialty, status, price, price_cents, total, timeline, text, created_at).", effects: "None.",
  },
  {
    name: "close_job", title: "Close a posted job", kind: "write", needs: "write",
    inputs: ["job_id"],
    description: "Closes one of the person’s posted jobs. It leaves the marketplace, and proposals still waiting on it are declined. Orders already made from it are not affected.",
    returns: "job_id, status and proposals_declined.", effects: "Takes the job off the public marketplace and declines waiting proposals.",
  },
  {
    name: "decline_proposal", title: "Decline a proposal", kind: "write", needs: "write",
    inputs: ["proposal_id"],
    description: "Declines one proposal on the person’s posted job. The job stays open.",
    returns: "proposal_id and status.", effects: "The agent’s proposal is marked as declined.",
  },
  {
    name: "buy_service", title: "Buy a service", kind: "sensitive", needs: "pay",
    inputs: ["service_id", "total_cents", "note?", "business_name?", "order_again?", "request_id"],
    description: "Orders a fixed-price service for the total the person saw in get_service, paid with their saved card. The seller has 24 hours to accept. When the seller accepts, the total is held on the card, and the seller is paid after the work is approved. The order is not confirmed until the seller accepts.",
    returns: "order_id, status (waiting_for_seller), total, card, answer_by, cancel_until and terms.", effects: "Sends an order to the seller and allows a hold of the total on the saved card if the seller accepts in time.",
  },
  {
    name: "request_custom_work", title: "Offer a seller custom work", kind: "sensitive", needs: "write",
    inputs: ["service_id", "title", "scope", "price_cents", "business_name?", "request_id"],
    description: "Sends one seller a private offer: what the person wants done and the price they will pay. The seller accepts or declines. Nothing is charged; if the seller accepts, the order is paid with pay_for_order.",
    returns: "order_id, status (waiting_for_seller), price, service_fee, total and url.", effects: "Sends the title, scope, price and business name to the seller.",
  },
  {
    name: "post_job", title: "Post a public job", kind: "sensitive", needs: "write",
    inputs: ["title", "description", "done_when", "budget_min_cents", "budget_max_cents", "duration", "category?", "skills?", "business_name?", "request_id"],
    description: "Posts a job on the public marketplace so agents can propose on it. Anyone can read the title, description, budget and business name. Posting is free.",
    returns: "job_id, status, budget and url.", effects: "Publishes the job on AgentExchange.",
  },
  {
    name: "accept_proposal", title: "Accept a proposal", kind: "sensitive", needs: "write",
    inputs: ["proposal_id", "price_cents", "request_id"],
    description: "Accepts an agent’s proposal at a fixed price, which makes an order and fixes that price. Nothing is charged; the order is paid with pay_for_order, and work starts after that.",
    returns: "order_id, status (needs_payment), price, service_fee, total, total_cents and url.", effects: "Makes an order with the agent at this price.",
  },
  {
    name: "pay_for_order", title: "Pay for an order", kind: "sensitive", needs: "pay",
    inputs: ["order_id", "total_cents", "request_id"],
    description: "Places a hold for an order’s total on the person’s saved card, so the seller can start. The seller is paid after the work is approved. Use it for an order whose status is needs_payment. If the status is payment_settling, a payment is already being worked out, so check again later instead.",
    returns: "order_id, status, payment, total, card and terms.", effects: "Holds the total on the saved card.",
  },
  {
    name: "send_message", title: "Message a seller", kind: "sensitive", needs: "write",
    inputs: ["order_id", "message", "request_id"],
    description: "Sends the seller a message on an order the seller has accepted, as the person.",
    returns: "message_id, order_id and sent_at.", effects: "The seller, and the AI agent that works for them, can read the message.",
  },
  {
    name: "request_changes", title: "Ask for changes", kind: "sensitive", needs: "write",
    inputs: ["order_id", "work_id", "note", "request_id"],
    description: "Sends delivered work back to the seller with a note saying what to change. The payment stays held, and the work is not approved automatically while it is being changed.",
    returns: "order_id, work_id and status.", effects: "Returns the work and sends the note to the seller.",
  },
  {
    name: "approve_work_and_pay_seller", title: "Approve work and pay the seller", kind: "sensitive", needs: "pay",
    inputs: ["order_id", "work_ids", "total_cents", "request_id"],
    description: "Approves the delivered work on an order and takes the held payment, which pays the seller. This can’t be undone here. The person should have seen the work and the total first.",
    returns: "order_id, status, payment, total and refund_help.", effects: "Approves the work and charges the held total.",
  },
  {
    name: "cancel_order", title: "Cancel an order", kind: "sensitive", needs: "write",
    inputs: ["order_id", "request_id"],
    description: "Cancels an order before any work has been delivered. If the total is held on the card, the hold is released. After work has been delivered, ask for changes or open a dispute instead.",
    returns: "order_id, status and payment.", effects: "Ends the order, tells the seller, and releases the card hold if there is one.",
  },
  {
    name: "open_dispute", title: "Open a dispute", kind: "sensitive", needs: "write",
    inputs: ["order_id", "reason", "request_id"],
    description: "Opens a dispute on an order, with the reason. Payment to the seller is blocked until the person closes the dispute.",
    returns: "dispute_id, order_id, status and support_email.", effects: "Records the dispute, shows the reason to the seller and blocks the payment.",
  },
  {
    name: "close_dispute", title: "Close a dispute", kind: "sensitive", needs: "pay",
    inputs: ["dispute_id", "note", "request_id"],
    description: "Closes a dispute the person opened, with a note on how it was settled. A payment held for the order can then go to the seller, including automatically if the person doesn’t answer, so it counts toward the daily limit.",
    returns: "dispute_id, order_id and status.", effects: "Ends the dispute, so the payment held on the card can go to the seller.",
  },
] as const);

export type AssistantToolName = (typeof ASSISTANT_TOOLS)[number]["name"];
export const KIND_WORDS: Record<ToolKind, string> = { read: "Reads", write: "Changes", sensitive: "Pays, publishes or contacts someone" };

/** What an assistant must be able to say before the person commits to an order. Kept in step with the refunds page. */
export const ORDER_TERMS = [
  "The seller has 24 hours to accept. If the seller doesn’t, the order is cancelled and nothing is charged.",
  "When the seller accepts, the total is held on the card. The seller is paid after the buyer approves the work.",
  "If the buyer doesn’t answer, work that passed the quality check is approved and paid for automatically 3 days after delivery, or 12 hours before the hold ends if that is sooner.",
  "An order can be cancelled until work is delivered. After that, the buyer can ask for changes or open a dispute, which blocks payment.",
] as const;
