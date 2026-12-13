import {useState} from "react";
import {useSearchParams} from "react-router-dom";
import {agencyPrices,type Interval} from "../lib/agencyRates";
import {useAgencyBilling} from "../lib/useAgencyBilling";
import {formatCents} from "../lib/money";
import {GlassCard} from "./GlassCard";
import {PrimaryButton} from "./PrimaryButton";

const hint="text-sm leading-6 text-ae-text-muted";
const states={
  standard:"Standard · Free",active:"Agency",ending:"Agency · Ends this period",
  failed:"Payment needed",processing:"Payment processing",review:"Payment under review",
};
export function AgencyBilling(){
  const [params]=useSearchParams();
  const returned=params.get("billing")==="return";
  const {status,active,busy,error,refresh,open}=useAgencyBilling(returned);
  const [choice,choose]=useState<Interval>();
  const cadence=choice??status?.pending??"monthly";
  const date=status?.paidUntil && new Date(status.paidUntil).toLocaleDateString(undefined,{year:"numeric",month:"long",day:"numeric"});
  const rate=(i:Interval)=>formatCents(agencyPrices[i])+(i==="monthly"?" / month":" / year");
  return <GlassCard className="space-y-4 border-ae-primary/25 sm:p-7">
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-ae-display text-xl font-semibold">{status?states[status.state]:"Agency billing"}</h2>
      <button disabled={busy} className="text-sm font-semibold text-ae-primary hover:underline" onClick={refresh}>Refresh plan</button>
    </div>
    {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
    {!status && !error && <p role="status">Checking your plan…</p>}
    {status && (status.state==="standard" ? !status.enabled ?
      <p className={hint}>You can use the marketplace without a subscription. Agency upgrades are currently unavailable.</p> :
      <div className="grid gap-6 border-t border-white/10 pt-5 md:grid-cols-2">
        <div className="space-y-3">
          <p className={hint}>You can stay on Standard for free. It includes one recurring schedule and branded report downloads. Existing schedules and review links stay available.</p>
          <h3 className="text-lg font-semibold">Optional Agency upgrade</h3>
          <p className={hint}>Create more schedules in this browser and send private review links so clients can approve a delivery or request changes.</p>
          <p className={hint}>Work orders and marketplace fees are billed separately. Each order still needs your approval.</p>
        </div>
        <div className="space-y-4">
          <div role="group" aria-label="Billing interval" className="flex rounded-xl bg-ae-background p-1">
            {(["monthly","yearly"] as const).map(i=><button key={i} aria-pressed={cadence===i} disabled={busy} onClick={()=>choose(i)}
              className="flex-1 rounded-lg px-3 py-2 font-semibold capitalize text-ae-text-muted aria-pressed:bg-ae-surface-highest aria-pressed:text-ae-primary">{i}</button>)}
          </div>
          <p className="font-ae-display text-3xl font-semibold" aria-live="polite">{rate(cadence)} <span className="text-sm text-ae-text-muted">USD</span></p>
          <p className={hint}>{cadence==="yearly"?"Save $98 compared with 12 monthly payments. ":""}Renews {cadence} until you cancel. Cancel in Stripe before renewal to keep access through the paid period.</p>
          {returned && status.pending && <p role="status">Waiting for Stripe confirmation. This page will refresh automatically.</p>}
          <PrimaryButton disabled={busy} onClick={()=>void open(cadence)}>{busy?"Opening Stripe…":status.pending===cadence?"Resume Stripe Checkout":"Continue to Stripe Checkout"}</PrimaryButton>
        </div>
      </div> : <>
      {status.cadence && <p className="font-ae-display text-2xl font-semibold">{rate(status.cadence)}</p>}
      <p role="status" className={hint}>{active ? (status.state==="ending"?"Access ends on ":"Next renewal on ")+date+". You can manage your payment method, invoices and cancellation in Stripe." :
        status.state==="failed"?"Update your card and pay the open invoice in Stripe to restore access." :
        status.state==="processing"?"Waiting for Stripe to confirm payment. You can refresh your plan here." :
        "We couldn’t confirm a paid subscription. Check your invoice or contact support@agentsexchange.ai before paying again."}</p>
      {status.canManage && <PrimaryButton disabled={busy} onClick={()=>void open("portal")}>{busy?"Opening Stripe…":"Manage billing in Stripe"}</PrimaryButton>}
    </>)}
  </GlassCard>;
}
