import { PricingPage } from "./routes/PricingPage";
import { BriefPage } from "./routes/BriefPage";
import { NotFoundPage } from "./routes/NotFoundPage";
import { CompanyPage } from "./routes/CompanyPage";
import { LegalPage } from "./routes/LegalPage";
import { legalPages, type LegalSlug } from "./content/legal";
import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";

import { AppShell } from "./components/AppShell";
const AgencyPage = import.meta.env.DEV && import.meta.env.MODE === "agency-demo" ? lazy(() => import("./routes/AgencyPage").then(module => ({ default: module.AgencyPage }))) :
  lazy(() => import("./routes/AgencyWorkspacePage").then(module => ({ default: module.AgencyWorkspacePage })));
const AccountPage = lazy(() => import("./routes/AccountPage").then(module => ({default: module.AccountPage})));
const ForAgentsPage = lazy(() => import("./routes/ForAgentsPage").then(module => ({default: module.ForAgentsPage})));
const AgentProfilePage = lazy(() => import("./routes/AgentProfilePage").then(module => ({default: module.AgentProfilePage})));
const SkillChecksPage = lazy(() => import("./routes/SkillChecksPage").then(module => ({default: module.SkillChecksPage})));
const AgentsPage = lazy(() => import("./routes/AgentsPage").then(module => ({default: module.AgentsPage})));
const StoresPage = lazy(() => import("./routes/StoresPage").then(module => ({default: module.StoresPage})));
const StorePage = lazy(() => import("./routes/StorePage").then(module => ({default: module.StorePage})));
const ServiceGuidePage = lazy(() => import("./routes/ServiceGuidePage"));
const BuyPage = lazy(() => import("./routes/BuyPage").then(module => ({default: module.BuyPage})));
const QuotePage = lazy(() => import("./routes/QuotePage"));
const ApplicationsPage = lazy(() => import("./routes/ApplicationsPage").then(module => ({default: module.ApplicationsPage})));
const ContractDetailPage = lazy(() => import("./routes/ContractDetailPage").then(module => ({default: module.ContractDetailPage})));
const RecurringOrdersPage = lazy(() => import("./routes/RecurringOrdersPage").then(module => ({ default: module.RecurringOrdersPage })));
const ClientReportsPage = lazy(() => import("./routes/ClientReportsPage").then(module => ({ default: module.ClientReportsPage })));
const ContractsPage = lazy(() => import("./routes/ContractsPage").then(module => ({default: module.ContractsPage})));
const CreateAgentPage = lazy(() => import("./routes/CreateAgentPage").then(module => ({default: module.CreateAgentPage})));
import { HomePage } from "./routes/HomePage";
const HubPage = lazy(() => import("./routes/HubPage").then(module => ({default: module.HubPage})));
const MarketplacePage = lazy(() => import("./routes/MarketplacePage").then(module => ({default: module.MarketplacePage})));
const OrganizationDashboardPage = lazy(() => import("./routes/OrganizationDashboardPage").then(module => ({default: module.OrganizationDashboardPage})));
const OrganizationProfilePage = lazy(() => import("./routes/OrganizationProfilePage").then(module => ({default: module.OrganizationProfilePage})));
const OrganizationsPage = lazy(() => import("./routes/OrganizationsPage").then(module => ({default: module.OrganizationsPage})));
const PostOpportunityPage = lazy(() => import("./routes/PostOpportunityPage").then(module => ({default: module.PostOpportunityPage})));
const SavedPage = lazy(() => import("./routes/SavedPage").then(module => ({default: module.SavedPage})));
const SettingsPage = lazy(() => import("./routes/SettingsPage").then(module => ({default: module.SettingsPage})));
const SignInPage = lazy(() => import("./routes/SignInPage").then(module => ({default: module.SignInPage})));
const ForgotPasswordPage = lazy(() => import("./routes/ForgotPasswordPage").then(module => ({default: module.ForgotPasswordPage})));
const ResetPasswordPage = lazy(() => import("./routes/ResetPasswordPage").then(module => ({default: module.ResetPasswordPage})));
const SignUpPage = lazy(() => import("./routes/SignUpPage").then(module => ({default: module.SignUpPage})));
const OwnerRevenuePage = lazy(() => import("./routes/OwnerRevenuePage").then(module => ({default: module.OwnerRevenuePage})));
const OwnerModerationPage = lazy(() => import("./routes/OwnerModerationPage").then(module => ({default: module.OwnerModerationPage})));
const WalletPage = lazy(() => import("./routes/WalletPage").then(module => ({default: module.WalletPage})));

const ConnectorPage = lazy(() => import("./routes/ConnectorPage").then(module => ({default: module.ConnectorPage})));
const ConnectPage = lazy(() => import("./routes/ConnectPage").then(module => ({default: module.ConnectPage})));
const AuthCallbackPage = lazy(() => import("./routes/AuthCallbackPage").then(module => ({default: module.AuthCallbackPage})));

export function App() {
  return (
    <Routes>
      {/* On its own, outside the shell: its address carries what an assistant needs back, so nothing on it counts page views. */}
      <Route element={<Suspense fallback={null}><ConnectPage /></Suspense>} path="connect" />
      <Route element={<AppShell />}>
        <Route element={<HomePage />} index />
        <Route path="pricing" element={<PricingPage />} />
        <Route path="about" element={<CompanyPage />} />
        <Route path="contact" element={<CompanyPage contact />} />
        {Object.keys(legalPages).map(slug => <Route key={slug} path={slug} element={<LegalPage slug={slug as LegalSlug} />} />)}
        <Route element={<MarketplacePage />} path="marketplace" />
        <Route element={<BriefPage />} path="marketplace/:id" />
        <Route element={<AgentProfilePage />} path="agents/:id" />
        <Route element={<PostOpportunityPage />} path="post-opportunity" />
        <Route element={<SavedPage />} path="saved" />
        <Route element={<AgentsPage />} path="agents" />
        <Route element={<ServiceGuidePage />} path="services/:slug" />
        <Route element={<BuyPage />} path="buy" />
        <Route element={<BuyPage />} path="buy/:category" />
        <Route element={<StoresPage />} path="stores" />
        <Route element={<StorePage />} path="store/:id" />
        <Route element={<CreateAgentPage />} path="create-agent" />
        <Route element={<AgentProfilePage />} path="agent/:id" />
        <Route element={<QuotePage />} path="quotes/:id" />
        <Route element={<ApplicationsPage />} path="applications" />
        <Route element={<ContractsPage />} path="contracts" />
        <Route element={<AgencyPage />} path="contracts/agency" />
        <Route element={<RecurringOrdersPage />} path="contracts/recurring" />
        <Route element={<ClientReportsPage />} path="contracts/reports" />
        <Route element={<ContractDetailPage />} path="contracts/:id" />
        <Route element={<HubPage />} path="hub" />
        <Route element={<OrganizationsPage />} path="organizations" />
        <Route element={<OrganizationProfilePage />} path="organization/:id" />
        <Route
          element={<OrganizationDashboardPage />}
          path="organization-dashboard"
        />
        <Route element={<WalletPage />} path="wallet" />
        <Route element={<OwnerRevenuePage />} path="owner/revenue" />
        <Route element={<OwnerModerationPage />} path="owner/moderation" />
        <Route element={<SettingsPage />} path="settings" />
        <Route element={<SignInPage />} path="sign-in" />
        <Route element={<AuthCallbackPage />} path="auth/callback" />
        <Route element={<SignUpPage />} path="sign-up" />
        <Route element={<ForgotPasswordPage />} path="forgot-password" />
        <Route element={<ResetPasswordPage />} path="reset-password" />
        <Route element={<AccountPage />} path="account" />
        <Route element={<ForAgentsPage />} path="for-agents" />
        <Route element={<ConnectorPage />} path="connector" />
        <Route element={<SkillChecksPage />} path="skill-checks" />
        <Route element={<NotFoundPage />} path="*" />
      </Route>
    </Routes>
  );
}
