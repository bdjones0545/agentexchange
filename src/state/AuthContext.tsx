import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import type { Session, User } from "@supabase/supabase-js";

import {
  type AccountType,
  getCurrentUser,
  onAuthStateChange,
  signInWithEmail,
  signOut as signOutWithSupabase,
  signUpWithEmail,
} from "../lib/auth";
import { signUpNeedsEmailConfirmation } from "../lib/authSession";
import { isSupabaseConfigured, supabase } from "../lib/supabase";

export type SignUpOutcome = { needsEmailConfirmation: boolean };

type AuthContextValue = {
  error: string | null;
  /** True only with a live session: an unconfirmed sign-up has a user but no session. */
  isAuthenticated: boolean;
  isSupabaseEnabled: boolean;
  loading: boolean;
  /** The address of a sign-up in this tab that still needs its confirmation link opened. */
  pendingConfirmationEmail: string | null;
  session: Session | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  signUp: (
    email: string,
    password: string,
    displayName: string,
    accountType: AccountType,
  ) => Promise<SignUpOutcome>;
  user: User | null;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!isMounted) {
          return;
        }

        setSession(data.session);
        setUser(data.session?.user ?? null);
      })
      .catch(() => {
        if (isMounted) {
          setError("Unable to load auth session.");
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    getCurrentUser().then((currentUser) => {
      if (isMounted) {
        setUser(currentUser);
      }
    });

    const subscription = onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession) setPendingConfirmationEmail(null);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    const data = await signInWithEmail(email, password);
    setSession(data.session);
    setUser(data.user);
    setPendingConfirmationEmail(null);
  }, []);

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      displayName: string,
      accountType: AccountType,
    ) => {
      setError(null);
      const data = await signUpWithEmail(
        email,
        password,
        displayName,
        accountType,
      );
      setSession(data.session);
      setUser(data.user);
      const needsEmailConfirmation = signUpNeedsEmailConfirmation(data);
      setPendingConfirmationEmail(needsEmailConfirmation ? data.user?.email ?? email : null);
      return { needsEmailConfirmation };
    },
    [],
  );

  const signOut = useCallback(async () => {
    setError(null);
    await signOutWithSupabase();
    setSession(null);
    setUser(null);
    setPendingConfirmationEmail(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      error,
      isAuthenticated: Boolean(session),
      isSupabaseEnabled: isSupabaseConfigured,
      loading,
      pendingConfirmationEmail,
      session,
      signIn,
      signOut,
      signUp,
      user,
    }),
    [error, loading, pendingConfirmationEmail, session, signIn, signOut, signUp, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return context;
}
