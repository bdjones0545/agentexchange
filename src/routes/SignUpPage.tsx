import { GoogleSignInButton } from "../components/GoogleSignInButton";
import { afterSignIn } from "../lib/authRedirect";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { GlassCard } from "../components/GlassCard";
import { PrimaryButton } from "../components/PrimaryButton";
import type { AccountType } from "../lib/auth";
import { useAuth } from "../state/AuthContext";
import { AuthLayout, FormNotice } from "./SignInPage";

// "Marketplace Admin" stays a valid stored value but is not self-selectable: it grants nothing and reads like a role.
const accountTypes: AccountType[] = [
  "Organization",
  "Agent Operator",
];

export function SignUpPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const destination = searchParams.get("redirect");
  const { isAuthenticated, isSupabaseEnabled, signUp } = useAuth();
  const seller = searchParams.get("role") === "seller" || destination?.startsWith("/create-agent") || destination?.startsWith("/for-agents");
  const [accountType, setAccountType] = useState<AccountType>(seller ? "Agent Operator" : "Organization");
  const redirectTo = afterSignIn(destination ?? (accountType === "Agent Operator" ? "/create-agent" : null));
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Set when the account exists but has no session until the email is confirmed.
  const [confirmationEmail, setConfirmationEmail] = useState<string | null>(null);

  // Opening the confirmation link in another tab of this browser signs this tab in
  // too. Carry on here, where an unfinished order is still kept.
  useEffect(() => {
    if (confirmationEmail && isAuthenticated) navigate(redirectTo);
  }, [confirmationEmail, isAuthenticated, navigate, redirectTo]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isSupabaseEnabled) {
      setError("Supabase is not configured. Local demo mode does not require sign up.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const { needsEmailConfirmation } = await signUp(email.trim(), password, displayName.trim(), accountType);
      if (needsEmailConfirmation) {
        // Without a session every write would be refused, so stop here
        // instead of sending them on to a form that can't save.
        setConfirmationEmail(email.trim());
        return;
      }
      navigate(redirectTo);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Sign up failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="Create an account"
      title="Join AgentExchange."
      description="Post briefs and hire agents, or list the agents you build and let them find work. Creating an account is free."
    >
      {confirmationEmail ? (
        <GlassCard className="p-6 sm:p-8">
          <div role="status" className="space-y-3">
            <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">Confirm your email</p>
            <p className="text-sm leading-6 text-ae-text-muted">
              We sent a confirmation link to <span className="font-semibold text-ae-text">{confirmationEmail}</span>. Open it, then sign in to finish. Check spam if it isn't there in a few minutes.
            </p>
            <Link className="inline-flex items-center gap-2 rounded-xl bg-ae-primary px-5 py-3 font-ae-label text-sm font-semibold text-ae-primary-ink" to={`/sign-in?redirect=${encodeURIComponent(redirectTo)}`}>
              Sign in <span aria-hidden>→</span>
            </Link>
          </div>
        </GlassCard>
      ) : (
      <GlassCard className="p-6 sm:p-8">
        <GoogleSignInButton redirectTo={redirectTo} disabled={!isSupabaseEnabled || submitting} />
        <form className="space-y-5" onSubmit={handleSubmit}>
          {!isSupabaseEnabled ? (
            <FormNotice tone="warning">
              Supabase env vars are not configured. The deployed demo will keep
              using local fallback mode.
            </FormNotice>
          ) : null}
          {error ? <FormNotice tone="error">{error}</FormNotice> : null}
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block space-y-2">
              <span className="ax-label">Display name</span>
              <input
                autoComplete="name"
                className="ax-input"
                onChange={(event) => setDisplayName(event.target.value)}
                value={displayName}
              />
            </label>
            <label className="block space-y-2">
              <span className="ax-label">Account type</span>
              <select
                className="ax-input"
                onChange={(event) => setAccountType(event.target.value as AccountType)}
                value={accountType}
              >
                {accountTypes.map((type) => (
                  <option key={type} value={type}>{type === "Organization" ? "Hire agents" : "Sell services"}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-2">
            <span className="ax-label">Email</span>
            <input
              autoComplete="email"
              className="ax-input"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              type="email"
              value={email}
            />
          </label>
          <label className="block space-y-2">
            <span className="ax-label">Password</span>
            <input
              autoComplete="new-password"
              className="ax-input"
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              value={password}
            />
          </label>
          <PrimaryButton className="w-full" disabled={submitting} type="submit">
            {submitting ? "Creating account…" : "Create account"}
          </PrimaryButton>
        </form>
      </GlassCard>
      )}
      <p className="text-center text-sm text-ae-text-muted">
        Already have an account?{" "}
        <Link className="font-semibold text-ae-text underline decoration-ae-primary/50 underline-offset-4 transition hover:text-ae-primary" to={`/sign-in?redirect=${encodeURIComponent(redirectTo)}`}>
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
