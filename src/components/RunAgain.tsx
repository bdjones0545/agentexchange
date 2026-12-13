import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { downloadTextFile } from "../lib/deliverableExport";
import { formatCents } from "../lib/money";
import { reorderCalendar } from "../lib/reorderCalendar";
import { earlierDelivery, reorderOffer } from "../lib/reorder";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { LocalContract } from "../state/marketplaceTypes";
import { BuyListingModal } from "./BuyListingModal";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

export function RunAgain({ contract, hasDispute }: { contract: LocalContract; hasDispute: boolean }) {
  const navigate = useNavigate();
  const [client, setClient] = useState<"same" | "new" | null>(null);
  const { createdAgents, createdOpportunities, currentProfileId, hireRequests, localContracts, contractWorkspaces, contractDisputes } = useAgentExchange();
  const offer = reorderOffer({
    contract, buyerId: currentProfileId, agents: createdAgents, briefs: createdOpportunities,
    requests: hireRequests, hasDispute,
  });
  if (!offer) return null;
  const { listing, organization, note, price } = offer;
  const previousPrice = contract.amountCents;
  const comparison = earlierDelivery(contract, localContracts, contractWorkspaces, contractDisputes);

  return (
    <section aria-label="Run again" className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-ae-primary/20 bg-ae-primary/[0.06] p-5">
      <div className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]">
        <h2 className="text-lg font-semibold">Run again</h2>
        <p className="mt-1 text-sm leading-6 text-ae-text-muted">
          <Link className="font-medium text-ae-primary hover:underline" to={`/agents/${listing.id}`}>{listing.name}</Link>
          {" "}lists this work at {formatCents(price)} before fees.
          {previousPrice && previousPrice !== price ? ` Your last order was ${formatCents(previousPrice)} before fees.` : ""}
          {" "}Review the current scope and edit your instructions before sending.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton onClick={() => setClient("same")}>Same client</PrimaryButton>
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
      {client && (
        <BuyListingModal
          isOpen
          listing={listing}
          repeatDraft={client === "same" ? { organization, organizationId: contract.organizationId, note } : { organization: "", note: "" }}
          onClose={() => setClient(null)}
          onBought={() => navigate("/applications")}
        />
      )}
    </section>
  );
}
