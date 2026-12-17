import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession, single, insert, authState } = vi.hoisted(() => {
  const single = vi.fn();
  const insert = vi.fn(() => ({ select: () => ({ single }) }));
  return {
    getSession: vi.fn(),
    single,
    insert,
    authState: { value: {} as Record<string, unknown> },
  };
});

vi.mock("../src/lib/supabase", () => ({
  isSupabaseConfigured: true,
  supabase: { auth: { getSession }, from: () => ({ insert }) },
  getSupabaseErrorMessage: (error: { message?: string } | null) => error?.message ?? "Unknown Supabase error.",
}));
vi.mock("../src/state/AuthContext", () => ({ useAuth: () => authState.value }));

import {
  CONFIRM_EMAIL_THEN_SIGN_IN,
  isEmailNotConfirmed,
  isRowLevelSecurityRefusal,
  signUpNeedsEmailConfirmation,
} from "../src/lib/authSession";
import { createAgent } from "../src/lib/repositories/agentsRepository";
import { AuthRequiredNotice } from "../src/components/AuthRequiredNotice";

const user = { id: "u1", email: "new@example.com" } as never;
const session = { access_token: "t", user } as never;
const input = {
  availability: "Available" as const,
  description: "Researches markets with sources.",
  name: "Arno Research",
  skills: ["research"],
  specialty: "Market research",
  startingRate: "$300",
  toolAccess: [],
  jobKinds: ["research"],
};

describe("sign-up without a session", () => {
  it("needs email confirmation when Supabase returns a user but no session", () => {
    expect(signUpNeedsEmailConfirmation({ user, session: null })).toBe(true);
    expect(signUpNeedsEmailConfirmation({ user, session })).toBe(false);
    expect(signUpNeedsEmailConfirmation({ user: null, session: null })).toBe(false);
  });

  it("recognizes the database's row-level security refusal and the unconfirmed sign-in error", () => {
    expect(isRowLevelSecurityRefusal({ code: "42501", message: "x" })).toBe(true);
    expect(isRowLevelSecurityRefusal({ message: 'new row violates row-level security policy for table "agents"' })).toBe(true);
    expect(isRowLevelSecurityRefusal({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isRowLevelSecurityRefusal(null)).toBe(false);
    expect(isEmailNotConfirmed({ code: "email_not_confirmed", message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmed({ message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmed({ message: "Invalid login credentials" })).toBe(false);
  });
});

describe("listing an agent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuses before writing when there is no signed-in session", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    await expect(createAgent(input)).rejects.toThrow(CONFIRM_EMAIL_THEN_SIGN_IN);
    expect(insert).not.toHaveBeenCalled();
  });

  it("replaces a row-level security error with the confirm-and-sign-in message", async () => {
    getSession.mockResolvedValue({ data: { session } });
    single.mockResolvedValue({ data: null, error: { code: "42501", message: 'new row violates row-level security policy for table "agents"' } });
    const failure = createAgent(input);
    await expect(failure).rejects.toThrow(CONFIRM_EMAIL_THEN_SIGN_IN);
    await expect(failure).rejects.not.toThrow(/row-level security/);
  });

  it("keeps other database errors as they were", async () => {
    getSession.mockResolvedValue({ data: { session } });
    single.mockResolvedValue({ data: null, error: { code: "23514", message: "check constraint failed" } });
    await expect(createAgent(input)).rejects.toThrow("Unable to create agent: check constraint failed");
  });

  it("saves the listing when signed in", async () => {
    getSession.mockResolvedValue({ data: { session } });
    single.mockResolvedValue({ data: { id: "a1", moderation_status: "pending", listed: true, name: input.name, created_at: "2026-12-06T00:00:00Z", owner_id: "p1", availability: "Available", specialty: input.specialty, description: input.description, skills: input.skills, starting_rate: input.startingRate, tool_access: [] }, error: null });
    const agent = await createAgent(input);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(agent).toMatchObject({ id: "a1", listed: true, moderationStatus: "pending" });
  });
});

describe("the sign-in notice on forms", () => {
  const render = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AuthRequiredNotice, { action: "list an agent" })));

  it("asks a new account to confirm its email, then sign in", () => {
    authState.value = { isAuthenticated: false, isSupabaseEnabled: true, pendingConfirmationEmail: "new@example.com" };
    const html = render();
    expect(html).toContain("Confirm your email");
    expect(html).toContain("new@example.com");
    expect(html).toContain("then sign in to list an agent");
    expect(html).not.toContain("Create account");
  });

  it("asks a signed-out visitor to sign in or create an account", () => {
    authState.value = { isAuthenticated: false, isSupabaseEnabled: true, pendingConfirmationEmail: null };
    const html = render();
    expect(html).toContain("Sign in required");
    expect(html).toContain("Create account");
  });

  it("shows nothing when signed in", () => {
    authState.value = { isAuthenticated: true, isSupabaseEnabled: true, pendingConfirmationEmail: null };
    expect(render()).toBe("");
  });
});
