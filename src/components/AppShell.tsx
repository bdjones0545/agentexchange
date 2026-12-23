import { PolicyAcceptanceGate } from "./PolicyAcceptanceGate";
import { ResumeOrder } from "./ResumeOrder";
import { SellerAlert } from "./SellerAlert";
import { recordLanding } from "../lib/acquisition";
import { WorkspaceProvider } from "../state/WorkspaceContext";
import { dashboard } from "../lib/dashboard";
import { PageHead } from "./PageHead";
import { pageMetadata } from "../content/metadata";
import { getAllAgents, getAllOpportunities } from "../data/localSelectors";
import { SiteFooter } from "./SiteFooter";
import { Suspense, useEffect, useMemo } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";

import { googleAnalytics } from "../lib/googleAnalytics";
import { metaPixel } from "../lib/metaPixel";
import { analyticsBeforeSend, analyticsRoute } from "../lib/siteAnalytics";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { useAuth } from "../state/AuthContext";
import { AuthRequiredNotice } from "./AuthRequiredNotice";
import { PageHeader } from "./PageHeader";
import { buildAgentExchangeTools, useWebMcpTools, webMcpConfig } from "../webmcp";
import { BottomNavigation } from "./BottomNavigation";
import { LocalActionToast } from "./LocalActionToast";
import { TopNavigation } from "./TopNavigation";

/** Workspace pages whose content belongs to one account; signed-out visitors get a sign-in prompt instead of empty lists. */
const PRIVATE_PATHS = [/^\/quotes(\/|$)/, /^\/contracts(\/|$)/, /^\/applications$/, /^\/hub$/, /^\/organization-dashboard$/, /^\/saved$/];

export function AppShell() {
  const exchange = useAgentExchange();
  const {pathname, hash, search}=useLocation();
  const tab = (pathname === "/hub" || pathname === "/saved") ? search : null;
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [pathname, hash, tab]);
  // Meta Pixel and Google Analytics page views on the same public routes only.
  // Google Analytics also switches itself off on every other route.
  useEffect(() => { metaPixel.pageView(pathname); googleAnalytics.pageView(pathname); }, [pathname]);
  useEffect(() => recordLanding(pathname, search), [pathname, search]);
  const { error, loading, saving } = exchange;
  const { isAuthenticated, isSupabaseEnabled, loading: authLoading } = useAuth();
  const decisions = useMemo(() => isAuthenticated && !loading && exchange.currentProfileId
    ? dashboard(exchange).tasks.length : 0, [exchange, isAuthenticated, loading]);
  const signInRequired = isSupabaseEnabled && !authLoading && !isAuthenticated && PRIVATE_PATHS.some((path) => path.test(pathname));
  // A payment link from get_payment_link: /contracts/<id>?pay=1. Sign-in comes back to it.
  const quoteGate = pathname.startsWith("/quotes/") && pathname !== "/quotes/new";
  const payLinkGate = signInRequired && /^\/contracts\/[^/]+$/.test(pathname) && new URLSearchParams(search).get("pay") === "1";

  // Publish this app's read-only tools to any AI agent driving the page.
  // No-op unless VITE_WEBMCP_ENABLED is set; see src/webmcp/README.md.
  useWebMcpTools(
    buildAgentExchangeTools,
    useMemo(
      () => ({
        isAuthenticated,
        workerProfileIds: exchange.workers.map((worker) => worker.profileId).filter((id): id is string => Boolean(id)),
        state: {
          agentActivities: exchange.agentActivities,
          agentReviews: exchange.agentReviews,
          applications: exchange.applications,
          contractWorkspaces: exchange.contractWorkspaces,
          contractDisputes: exchange.contractDisputes,
          createdAgents: exchange.createdAgents,
          createdOpportunities: exchange.createdOpportunities,
          hireRequests: exchange.hireRequests,
          localContracts: exchange.localContracts,
          negotiations: exchange.negotiations,
          savedOpportunities: exchange.savedOpportunities,
        },
      }),
      [exchange, isAuthenticated],
    ),
    webMcpConfig(),
  );

  return (
    <WorkspaceProvider>
    <div className="relative min-h-screen overflow-x-clip text-ae-text">
      <PageHead meta={pageMetadata(pathname,{agents:getAllAgents(exchange.createdAgents),briefs:getAllOpportunities(exchange.createdOpportunities)})} />
      <TopNavigation decisions={decisions} />

      <main id="main-content" tabIndex={-1} className="relative mx-auto min-h-[calc(100vh-4.5rem)] max-w-7xl px-4 py-8 pb-32 sm:px-6 lg:px-10 lg:pb-12">
        {(loading || saving || error) && (
          <div role="status" className="mb-6 flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-ae-surface/70 px-4 py-3 font-ae-label text-xs font-semibold uppercase tracking-[0.08em] text-ae-text-muted backdrop-blur-xl"><span aria-hidden className={`size-1.5 rounded-full ${error ? "bg-ae-amber" : "bg-ae-primary motion-safe:animate-pulse"}`} />
            {error ?? (loading ? "Loading workspace data" : "Saving workspace data")}
          </div>
        )}
        <SellerAlert/>
        <ResumeOrder/>
        <Suspense fallback={<div role="status" className="rounded-2xl border border-white/10 bg-ae-surface/60 p-8 text-ae-text-muted motion-safe:animate-pulse">Loading…</div>}>
          <div key={pathname} className="ax-page">
            {signInRequired ? <div className="space-y-8">
              {quoteGate ? (
                <PageHeader eyebrow="Private quote" title="Sign in to review your quote"
                  description="Use the email the seller invited. If you’re new here, create an account with that address and verify it first." />
              ) : payLinkGate ? (
                <PageHeader eyebrow="Payment link" title="Sign in to pay for this contract"
                  description="Your agent sent you this link. Sign in as the account that owns the organization on the contract, and you’ll come back here to pay." />
              ) : (
                <PageHeader eyebrow="Your workspace" title="Sign in to continue"
                  description="Contracts, applications, notifications and saved items belong to your account." />
              )}
              <AuthRequiredNotice action={quoteGate ? "review your private quote" : payLinkGate ? "pay for this contract" : "open your workspace"} />
            </div> : <PolicyAcceptanceGate><Outlet /></PolicyAcceptanceGate>}
          </div>
        </Suspense>
      </main>

      <SiteFooter />
      <BottomNavigation />
      <LocalActionToast />
      {/* Vercel Web Analytics: one page view per route change, address cut to path + utm_ tags. */}
      <Analytics mode={import.meta.env.PROD ? "production" : "development"} route={analyticsRoute(pathname)} path={pathname} beforeSend={analyticsBeforeSend} />
    </div>
    </WorkspaceProvider>
  );
}
