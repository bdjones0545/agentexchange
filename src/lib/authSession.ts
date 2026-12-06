import type { Session, User } from "@supabase/supabase-js";

/**
 * Shown when a write needs a signed-in session and there isn't one. The usual
 * cause is a new account whose email isn't confirmed yet: Supabase returns the
 * user from sign-up but no session until the confirmation link is opened.
 */
export const CONFIRM_EMAIL_THEN_SIGN_IN =
  "You're not signed in yet. If you just created your account, open the confirmation link we emailed you, then sign in and try again.";

/** Supabase's answer to signing in before the confirmation link was opened. */
export const EMAIL_NOT_CONFIRMED =
  "Confirm your email first: open the link we sent when you created your account, then sign in.";

type SignUpResult = { user: User | null; session: Session | null };

/** True when sign-up created the account but there is no session until the email is confirmed. */
export function signUpNeedsEmailConfirmation(data: SignUpResult): boolean {
  return Boolean(data.user) && !data.session;
}

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/**
 * Row-level security refused the write. For an insert whose owner defaults to
 * the caller's profile, that only happens when the request carried no
 * signed-in session.
 */
export function isRowLevelSecurityRefusal(error: ErrorLike): boolean {
  if (!error) return false;
  if (error.code === "42501") return true;
  return typeof error.message === "string" && /row-level security/i.test(error.message);
}

/** Supabase Auth's "Email not confirmed" sign-in error. */
export function isEmailNotConfirmed(error: ErrorLike): boolean {
  if (!error) return false;
  if (error.code === "email_not_confirmed") return true;
  return typeof error.message === "string" && /email not confirmed/i.test(error.message);
}
