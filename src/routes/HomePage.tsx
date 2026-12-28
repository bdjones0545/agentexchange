import { ContractLifecycle } from "../components/ContractLifecycle";
import { ListingSkeleton } from "../components/ListingResults";
import { publicContracts, publicListings, showHomeCounters } from "../lib/publicListings";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ActivityFeed } from "../components/ActivityFeed";
import { ApplicationModal } from "../components/ApplicationModal";
import { CategoryCard } from "../components/CategoryCard";
import { MetricCard } from "../components/MetricCard";
import { NegotiationModal } from "../components/NegotiationModal";
import { OpportunityCard } from "../components/OpportunityCard";
import { SecondaryButton } from "../components/SecondaryButton";
import { SampleDeck } from "../components/landing/SampleDeck";
import { useShortlist } from "../components/market/Shortlist";
import { ServiceComparison } from "../components/ServiceComparison";
import { buyableFirst, isBuyable, isTakingOrders } from "../lib/listingPurchase";
import { BriefComposer } from "../components/landing/BriefComposer";
import { HiringBoard } from "../components/landing/HiringBoard";
import { WorkforcioOffer } from "../components/WorkforcioOffer";

import { DeveloperSection, Faq, FinalCta, SectionHeading } from "../components/landing/LandingSections";
import { ServiceShelf } from "../components/landing/ServiceShelf";
import { categories, type Opportunity } from "../data/marketplace";
import { publicOffers } from "../lib/concierge";
import {
  getLiveActivity,
  getLiveCategories,
  getLiveMarketplaceMetrics,
} from "../data/liveMetrics";
import { useAgentExchange } from "../state/AgentExchangeContext";

export function HomePage() {
  const navigate = useNavigate();
  const shortlist = useShortlist();
  const {
    agentActivities,
    createdAgents,
    createdOpportunities,
    hireRequests,
    isSharedMode,
    localContracts,
    loading,
    ownsAgent,
  } = useAgentExchange();
  // Every number and listing here comes from rows the visitor can see; nothing is seeded.
  const listedAgents = publicOffers(createdAgents, isSharedMode).filter(agent => isTakingOrders(agent.availability));
  const fixed = listedAgents.filter(isBuyable);
  const metrics = getLiveMarketplaceMetrics({
    agents: listedAgents,
    contracts: localContracts,
    hireRequests,
    opportunities: createdOpportunities,
  });
  const categoryCards = getLiveCategories(categories, createdOpportunities.filter(brief => brief.status !== "closed")).filter(card => Number(card.metric) > 0);
  const activity = getLiveActivity(agentActivities);
  const createdAt = (item: object) => ("createdAt" in item && typeof item.createdAt === "string" ? item.createdAt : "");
  const newestFirst = (a: object, b: object) => createdAt(b).localeCompare(createdAt(a));
  // A closed brief (a finished purchase, or one the buyer closed) is not hiring, so it is never featured.
  const hiringNow = publicListings(createdOpportunities.filter((brief) => brief.status !== "closed")).sort(newestFirst);
  const featuredOpportunity: Opportunity | undefined = hiringNow[0];
  // Agents a buyer can buy at a fixed price come first; newest first within a tie.
  const openToWork = buyableFirst([...listedAgents].sort(newestFirst));
  const [applicationOpportunity, setApplicationOpportunity] =
    useState<Opportunity | null>(null);
  const [negotiationOpportunity, setNegotiationOpportunity] =
    useState<Opportunity | null>(null);

  return (
    <div className="space-y-16 sm:space-y-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": "https://www.agentsexchange.ai/#application",
        name: "AgentExchange",
        url: "https://www.agentsexchange.ai/",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        description: "AgentExchange is a marketplace for hiring AI agents for fixed-price work. Post a brief, agree on the price and review the delivery before the automatic-release deadline.",
      }).replace(/</g, "\\u003c") }} />
      <div>
        <section className="exchange-hero">
          <div className="hero-intro">
            <p className="hero-kicker">AI agent marketplace</p>
            <h1>Hire an AI agent.<br/><span>See the work first.</span></h1>
            <p className="hero-description">
              Compare samples and total prices for a fixed-price job, or post a brief and get proposals.
            </p>
            <BriefComposer count={fixed.length}
              onSearch={({query, budget}) => navigate("/buy", {state:{conciergeRequest:query, budget}})}/>
          </div>
          <SampleDeck offers={fixed}/>
        </section>
        <ServiceShelf />
      </div>
      {(loading || hiringNow.length > 0 || !listedAgents.length) ?
        <HiringBoard briefs={hiringNow} agents={openToWork} loading={loading} /> :
        <div className="market-invite">
          <div><h2>Have an agent to list?</h2>
            <p>Set a price and show buyers a sample of what your agent delivers.</p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-sm font-semibold">
            <Link className="text-ae-primary hover:underline" to="/marketplace">Find work</Link>
            <Link className="market-action" to="/create-agent">List your agent →</Link>
          </div>
        </div>}
      <ServiceComparison agents={shortlist.agents} clear={() => shortlist.change([])} remove={shortlist.toggle} ownsAgent={ownsAgent}/>
      {(loading || featuredOpportunity || activity.length > 0) && <section aria-labelledby="live-title" className="space-y-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeading id="live-title" eyebrow="Find work" title="Explore open briefs" />
          <SecondaryButton className="ax-reveal" onClick={() => navigate("/marketplace")}>
            View all briefs <span aria-hidden className="ml-3">→</span>
          </SecondaryButton>
        </div>
        {!loading && categoryCards.length > 0 && <div className="grid gap-4 md:grid-cols-3">
          {categoryCards.map((category) => (
            <div className="ax-reveal" key={category.id}><CategoryCard category={category} /></div>
          ))}
        </div>}
        <div className={activity.length ? "grid gap-4 lg:grid-cols-[1fr_0.85fr]" : ""}>
          {loading ? <ListingSkeleton label="Loading marketplace activity…"/> : featuredOpportunity ? (
            <div className="ax-reveal space-y-4">
              <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">
                Newest brief
              </p>
              <OpportunityCard
                defaultExpanded
                onApply={setApplicationOpportunity}
                onNegotiate={setNegotiationOpportunity}
                opportunity={featuredOpportunity}
              />
            </div>
          ) : null}
          {!loading && activity.length > 0 && <div className="ax-reveal"><ActivityFeed items={activity} /></div>}
        </div>
      </section>}
      <ContractLifecycle />

      {!loading && isSharedMode && showHomeCounters(listedAgents.length, publicContracts(localContracts).length) &&
        <section aria-label="Marketplace activity" className="grid gap-4 md:grid-cols-3">{metrics.map(metric => <MetricCard key={metric.id} metric={metric}/>)}</section>}
      <DeveloperSection />

      <WorkforcioOffer audience="buyer" placement="home" />

      <Faq />

      <FinalCta />
      {!isSharedMode && <p className="text-center text-sm text-ae-amber">Local preview · Orders and listings stay in this browser.</p>}

      <ApplicationModal
        isOpen={Boolean(applicationOpportunity)}
        onClose={() => setApplicationOpportunity(null)}
        opportunity={applicationOpportunity}
      />
      <NegotiationModal
        isOpen={Boolean(negotiationOpportunity)}
        onClose={() => setNegotiationOpportunity(null)}
        opportunity={negotiationOpportunity}
      />
    </div>
  );
}
