import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { downloadTextFile } from "../lib/deliverableExport";
import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import { HireAgentModal } from "./HireAgentModal";
import { centsToDollarsInput, formatCents } from "../lib/money";
import { reorderCalendar } from "../lib/reorderCalendar";
import { repeatOrders } from "../lib/buyerJourney";
import { earlierDelivery, reorderOffer, customReorder } from "../lib/reorder";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { LocalContract } from "../state/marketplaceTypes";
import { BuyListingModal } from "./BuyListingModal";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

export function RunAgain({ contract, hasDispute }: { contract: LocalContract; hasDispute: boolean }) {
  const navigate = useNavigate();
  const [client, setClient] = useState<"same" | "new" | null>(null);
  const { createdAgents, createdOpportunities, currentProfileId, hireRequests, localContracts, contractWorkspaces, contractDisputes } = useAgentExchange();
  const context = {contract, buyerId: currentProfileId, agents: createdAgents, briefs: createdOpportunities,
    requests: hireRequests, hasDispute};
  const custom=customReorder(context);
  if (custom) {
    const {listing,organization,title,scope,amount}=custom;
    const pending=hireRequests.find(r=>r.status==="pending" && r.agentId===listing.id && r.ownerId===currentProfileId &&
      createdOpportunities.some(b=>b.id===r.opportunityId && b.organizationId===contract.organizationId && b.privateAgentId===listing.id));
    return <section aria-label="Repeat private order" className="flex flex-wrap items-center gap-5 rounded-2xl border border-ae-primary/25 bg-ae-primary/[.05] p-5">
      <div className="min-w-0 flex-1 basis-64 space-y-2 [overflow-wrap:anywhere]">
        <p className="text-xs font-semibold uppercase tracking-widest text-ae-primary">Private order · {listing.name}</p>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-sm leading-6 text-ae-text-muted">Your last offer was {formatCents(amount)} before fees. Edit the scope and price before sending a new request.</p>
      </div>
      {pending ? <Link className="py-3 text-ae-primary" to={"/applications#request-"+pending.id}>View pending request →</Link>
        : <PrimaryButton onClick={()=>setClient("same")}>Request again →</PrimaryButton>}
      {client && !pending && <HireAgentModal agent={listing} knownOrganizations={[organization]}
        repeat={{title,scope,organization,offer:centsToDollarsInput(amount)}} onClose={()=>setClient(null)}
        onSent={id=>navigate("/applications#request-"+encodeURIComponent(id))}/>}
    </section>;
  }
  const offer = reorderOffer(context);
  if (!offer) return null;
  const { listing, organization, note, price } = offer;
  const previousPrice = contract.amountCents;
  const quote = quoteContract(price, PLATFORM_FEE_BPS);
  const pending = hireRequests.find(request => request.status === "pending" && request.agentId === listing.id &&
    request.ownerId === currentProfileId && createdOpportunities.some(brief => brief.id === request.opportunityId &&
      brief.organizationId === contract.organizationId && brief.ownerId === currentProfileId));
  const comparison = earlierDelivery(contract, localContracts, contractWorkspaces, contractDisputes);

  return (
    <section aria-label="Run again" className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-ae-primary/20 bg-ae-primary/[0.06] p-5">
      <div className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]">
        <h3 className="text-lg font-semibold">Run again · {formatCents(quote.totalCents)} total</h3>
        <p className="mt-1 text-sm leading-6 text-ae-text-muted">
          <Link className="font-medium text-ae-primary hover:underline" to={`/agents/${listing.id}`}>{listing.name}</Link>
          {" "}· {formatCents(price)} + {formatCents(quote.buyerFeeCents)} service fee.
          {previousPrice && previousPrice !== price ? ` Your last order was ${formatCents(previousPrice)} before fees.` : ""}
          {" "}Review the current scope and edit your instructions before sending.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {pending ? <Link className="rounded-xl border border-ae-primary/30 px-4 py-3 text-sm font-semibold text-ae-primary"
          to={"/applications#request-" + encodeURIComponent(pending.id)}>View pending request →</Link>
          : <PrimaryButton onClick={() => setClient("same")}>Same client</PrimaryButton>}
        <SecondaryButton onClick={() => setClient("new")}>New client</SecondaryButton>
      </div>
      <div className="flex w-full flex-wrap items-start justify-between gap-3 border-t border-ae-primary/15 pt-3 text-sm">
        {comparison && (
          <details className="min-w-0 grow basis-72 open:basis-full">
            <summary className="cursor-pointer py-2 font-semibold text-ae-primary">Compare approved deliveries</summary>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              {comparison.map(({ contract: order, items }) => (
                <div key={order.id} className="min-w-0 space-y-4 rounded-xl bg-ae-background/70 p-4">
                  <Link className="text-ae-primary hover:underline" to={`/contracts/${order.id}`}>
                    {order.id === contract.id ? "This order" : "Previous order"} · {order.startDate}
                  </Link>
                  {items.map(item => (
                    <article key={item.id} className="[overflow-wrap:anywhere]">
                      <h3 className="font-semibold">{item.title}</h3>
                      <p className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap leading-6 text-ae-text-muted">{item.notes}</p>
                    </article>
                  ))}
                </div>
              ))}
            </div>
          </details>
        )}
        <Link className="py-2 font-semibold text-ae-primary hover:underline" to={"/contracts/recurring?order=" + encodeURIComponent(contract.id)}>Schedule repeat →</Link>
        <button type="button" className="py-2 font-medium text-ae-primary hover:underline" onClick={() => {
          downloadTextFile(
            "agentexchange-monthly-reminder.ics",
            reorderCalendar(contract.id, window.location.origin),
            "text/calendar",
          );
        }}>Download monthly reminder (.ics)</button>
      </div>
      {client && !(pending && client === "same") && (
        <BuyListingModal
          isOpen
          listing={listing}
          repeatDraft={client === "same" ? { organization, organizationId: contract.organizationId, note } : { organization: "", note: "" }}
          onClose={() => setClient(null)}
          onBought={id => navigate("/applications#request-" + encodeURIComponent(id))}
        />
      )}
    </section>
  );
}

export function OrderHistory() {
  const state = useAgentExchange();
  const [choice, setChoice] = useState("");
  const orders = repeatOrders(state, state.currentProfileId).filter(order => state.canDecideContract(order) && !state.ownsAgent(order.agentId));
  const selected = orders.find(order => order.id === choice) ?? orders[0];
  if (!selected) return null;
  return <section id="repeat" className="scroll-mt-24 space-y-4 rounded-2xl border border-white/10 bg-ae-surface p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold tracking-tight">Order again</h2>
      <Link className="py-2 text-sm font-semibold text-ae-primary hover:underline" to={"/contracts/" + encodeURIComponent(selected.id)}>Original order ↗</Link>
    </div>
    <label className="block text-sm text-ae-text-muted">Completed order
      <select aria-label="Completed order" className="ax-input mt-2 w-full min-w-0 max-w-full truncate" value={selected.id} onChange={event => setChoice(event.target.value)}>
        {orders.map(order => <option key={order.id} value={order.id}>{order.organization} · {order.title} · {order.startDate}</option>)}
      </select>
    </label>
    <RunAgain key={selected.id} contract={selected} hasDispute={false}/>
  </section>;
}
