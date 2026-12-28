import { Link } from "react-router-dom";
import { quotePath } from "../lib/privateQuotes";
import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import { MIN_PRICE_CENTS, previousPurchaseNote } from "../lib/listingPurchase";
import { formatCents } from "../lib/money";
import { useAgentExchange } from "../state/AgentExchangeContext";

export function PrivateScope({ requestId, inContract = false, compactBuyerPrice = false }: { requestId?: string; inContract?: boolean; compactBuyerPrice?: boolean }) {
  const { createdOpportunities, hireRequests, privateQuotes, canAcceptHireRequest } = useAgentExchange();
  const request = hireRequests.find(item => item.id === requestId);
  const brief = request && createdOpportunities.find(item => item.id === request.opportunityId);
  if (!request || !brief?.privateAgentId || brief.privateAgentId !== request.agentId) return null;

  const offer = privateQuotes?.find(item => item.acceptedRequest === requestId);
  const custom = brief.title.startsWith("Custom: ");
  const seller = canAcceptHireRequest(request);
  const quote = request.amountCents && request.amountCents >= MIN_PRICE_CENTS
    ? quoteContract(request.amountCents, PLATFORM_FEE_BPS) : null;
  const note = custom ? brief.summary : previousPurchaseNote(brief.summary);
  return (
    <details open={!inContract} className="rounded-2xl border border-ae-primary/15 bg-ae-primary/[0.035] px-4 py-3 text-sm leading-6">
      <summary className="cursor-pointer break-words font-medium text-ae-primary">
        {custom ? "Private scope" : "Private order"} · {brief.organization}
      </summary>
      <div className="mt-3 space-y-2 [overflow-wrap:anywhere]">
        {custom && inContract && <p className="text-base font-semibold">{brief.title.slice("Custom: ".length)}</p>}
        <p className="whitespace-pre-wrap text-ae-text">{note || (note === "" ? "No additional instructions." : brief.summary)}</p>
        {offer && <p className="text-ae-text-muted">Delivery in {brief.duration} · <Link className="text-ae-primary hover:underline" to={quotePath(offer.id)}>View quote history</Link></p>}
        {!custom && note !== null && <details>
          <summary className="cursor-pointer text-ae-text-muted">Original listing and instructions</summary>
          <p className="mt-2 whitespace-pre-wrap">{brief.summary}</p>
        </details>}
        {custom && request.status === "pending" && quote && (seller || !compactBuyerPrice) && (
          <p className="border-t border-white/10 pt-3 text-ae-text-muted">
            {seller
              ? `You’ll receive ${formatCents(quote.operatorNetCents)} after the ${formatCents(quote.platformFeeCents)} platform fee. Wait for funding before starting work.`
              : `If the seller accepts, you’ll fund ${formatCents(quote.totalCents)} including the service fee.`}
          </p>
        )}
      </div>
    </details>
  );
}
