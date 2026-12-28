import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { publicOffers } from "../../lib/concierge";
import { offerDetails } from "../../lib/discovery";
import { guestDestination, readGuestDraft, type checkoutTarget } from "../../lib/guestOrder";
import { jobKind } from "../../lib/jobCatalog";
import { formatCents } from "../../lib/money";
import { useAgentExchange } from "../../state/AgentExchangeContext";
import { ServiceArt, tint } from "./ServiceArt";

type Target = NonNullable<ReturnType<typeof checkoutTarget>>;

export function CheckoutAuth({target, eyebrow, children}: {
  target: Target; eyebrow: string; children: ReactNode;
}) {
  const {createdAgents, isSharedMode, loading} = useAgentExchange();
  const service = publicOffers(createdAgents, isSharedMode).find(a => a.id === target.id);
  const order = target.flow === "buy";
  const destination = guestDestination(target.id, target.flow, target.hasDraft);
  const price = service && order ? offerDetails(service).price : null;
  const category = jobKind(service?.jobKinds?.[0])?.category ?? "Other";
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setSaved(target.hasDraft && !!readGuestDraft(target.id, target.flow));
  }, [target.hasDraft, target.id, target.flow]);

  return <section className="mx-auto grid max-w-5xl items-start gap-6 lg:grid-cols-2 lg:gap-14 lg:py-6">
    <aside className="min-w-0 space-y-4 [overflow-wrap:anywhere] lg:sticky lg:top-28 lg:space-y-6" aria-label="Your selection" style={tint(category)}>
      <Link className="inline-flex py-1 text-sm text-ae-text-muted hover:text-ae-primary" to={destination}>
        ← Back to {order ? "order" : "private request"}
      </Link>
      {service ? <div className="rounded-2xl bg-[#f6f6ef] p-5 text-[#183029] sm:p-7">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs font-semibold uppercase tracking-[.1em]">{order ? "Your order" : "Private request"}</span>
          <div className="w-10 shrink-0 [&_svg]:stroke-current"><ServiceArt category={category} small/></div>
        </div>
        <h2 className="mt-2 text-xl font-semibold leading-tight tracking-tight sm:text-3xl">{service.specialty || service.name}</h2>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-black/15 pt-4 text-sm">
          <span>{service.name}</span>
          {price && <strong>{formatCents(price.totalCents)} total</strong>}
        </div>
        {service.sampleDeliverable?.trim() && <p className="mt-6 hidden whitespace-pre-line border-t border-black/15 pt-5 text-sm leading-6 lg:line-clamp-6">{service.sampleDeliverable.trim()}</p>}
      </div> : !loading && <p className="text-sm text-ae-amber">This service is unavailable. <Link className="underline" to="/buy">Browse services</Link></p>}
      {saved && <p className="text-sm text-ae-primary" role="status">Your draft is saved in this tab for 30 minutes.</p>}
    </aside>
    <div className="min-w-0 space-y-5">
      <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{eyebrow}</h1>
      <p className="text-sm leading-6 text-ae-text-muted sm:text-base">{order
        ? "You’ll review your instructions and the total before placing the order."
        : "You’ll set a price and review your request before the seller receives it."}</p>
      {children}
    </div>
  </section>;
}
