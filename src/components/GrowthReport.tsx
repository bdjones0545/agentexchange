import { useState } from "react";
import { campaignUrl, channelLabel, destinations } from "../lib/channels";
import { conversion, nextExperiment, rankedChannels, weeklyBrief, type Growth } from "../lib/growth";
import { formatCents } from "../lib/money";
import { GlassCard } from "./GlassCard";

const muted="text-sm leading-6 text-ae-text-muted";
const button="rounded-xl border border-white/15 px-4 py-3 text-sm font-semibold text-ae-primary hover:border-ae-primary/50";
function Copy({text,label}:{text:string; label:string}) {
  const [status,set]=useState("");
  return <div className="space-y-2">
    <button className={button} disabled={!text} onClick={async()=>{
      try { await navigator.clipboard.writeText(text); set("Copied"); } catch { set("Select and copy below"); }
    }}>{label}</button>
    <span role="status" className="ml-3 text-sm text-ae-primary">{status}</span>
    {status==="Select and copy below" && <textarea readOnly aria-label={label} className="ax-input" onFocus={e=>e.target.select()} value={text}/>}
  </div>;
}

function CampaignBuilder() {
  const [source,setSource]=useState<"partner"|"workforcio"|"github">("workforcio");
  const [number,setNumber]=useState("1");
  const [path,setPath]=useState("/services/competitor-research");
  const url=campaignUrl(source,Number(number),path);
  return <details className="border-t border-white/10 pt-5">
    <summary className="cursor-pointer font-semibold text-ae-primary">Create a campaign link</summary>
    <div className="mt-4 grid gap-4 text-sm sm:grid-cols-[1fr_.7fr_1.5fr]">
      <label>Source<select className="ax-input mt-1 w-full" value={source} onChange={e=>setSource(e.target.value==="github"?"github":e.target.value==="partner"?"partner":"workforcio")}>
        <option value="workforcio">Workforcio</option><option value="partner">Partner</option><option value="github">GitHub</option>
      </select></label>
      <label>Campaign number<input type="number" min="1" max="99" className="ax-input mt-1 w-full" value={number} onChange={e=>setNumber(e.target.value)}/></label>
      <label>Destination<select className="ax-input mt-1 w-full" value={path} onChange={e=>setPath(e.target.value)}>
        {destinations.map(d=><option key={d.path} value={d.path}>{d.label}</option>)}
      </select></label>
    </div>
    <p className={"mt-4 "+muted}>Use a different number for each campaign or partner. Reusing a number groups results for the same destination.</p>
    <p className="my-3 rounded-xl bg-black/20 p-4 font-mono text-xs leading-6 [overflow-wrap:anywhere]">{url||"Choose a whole number from 1 to 99."}</p>
    <Copy key={url} text={url} label="Copy campaign link"/>
  </details>;
}

export function GrowthReport({data}:{data?:Growth|null}) {
  const [period,select]=useState<"week"|"month"|"previous">("week");
  if (!data) return <GlassCard>Campaign reporting is unavailable. Your revenue report is still available below.</GlassCard>;
  const report=data[period], t=report.totals;
  const rows=rankedChannels(report);
  const previous=data.previous.totals;
  const brief=weeklyBrief(data);
  return <GlassCard id="growth" className="scroll-mt-24 space-y-6 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-ae-primary">Buyer growth</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Which channels bring buyers?</h2>
        <p className={"mt-1 "+muted}>{report.from} – {report.to} · UTC</p>
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl bg-black/25 p-1">
        {(["previous","week","month"] as const).map((p,i)=><button key={p} aria-pressed={period===p} onClick={()=>select(p)}
          className="rounded-lg px-3 py-3 text-sm text-ae-text-muted aria-pressed:bg-white/10 aria-pressed:text-ae-primary">
          {["Prior 7","Last 7 days","30 days"][i]}</button>)}
      </div>
    </div>
    <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
      <dl className="grid grid-cols-2 gap-5">
        {[["First-time buyers",t.first??0,previous.first??0],["Paid orders",t.paid??0,previous.paid??0],
          ["Work sold",formatCents(t.volume??0),formatCents(previous.volume??0)],["Gross fees",formatCents(t.fees??0),formatCents(previous.fees??0)]].map(([name,value,prior])=>
          <div key={name}><dt className={muted}>{name}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
            {period==="week" && <dd className="mt-1 text-xs text-ae-text-muted">{prior} in prior 7 days</dd>}</div>)}
      </dl>
      <div className="rounded-2xl border border-ae-primary/20 bg-ae-primary/[.05] p-5">
        <h3 className="font-semibold text-ae-primary">Next experiment</h3>
        <p className="mt-3 leading-7">{nextExperiment(t)}</p>
      </div>
    </div>
    <section className="border-t border-white/10 pt-5" aria-labelledby="checkout-activity">
      <h3 id="checkout-activity" className="font-semibold">Checkout activity</h3>
      <dl className="my-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
        {([["Forms opened","start"],["Edited details","details"],["Entered offer","offer"],
          ["Card setup","card"],["Requests sent","requests"],["Submission issues","retry"]] as const).map(([label,key])=>
          <div key={key} className="border-l-2 border-white/15 px-3">
            <dt className="text-xs text-ae-text-muted">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{(t[key]??0).toLocaleString("en-US")}</dd>
            {period==="week" && <dd className="mt-1 text-xs text-ae-text-muted">{previous[key]??0} last week</dd>}
          </div>)}
      </dl>
      <p className={muted}>A link can open an order or request form automatically. Edits include guest instructions. Counts overlap and people can skip steps.</p>
      {!!t.resume && <p className={muted}>{t.resume} returns to unfinished orders</p>}
      {!!t.requests && <p className="mt-2 font-semibold text-ae-primary">{t.converted??0} of {t.requests} tracked requests turned into paid orders · {conversion(t)}</p>}
    </section>
    {rows.length ? <div role="region" tabIndex={0} aria-label="Channel results" className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead><tr>{["Source and entry page","Visits","Samples","Forms opened","Edited details","Requests","Converted","New buyers","Paid","Fees"].map(s=>
          <th scope="col" className="px-3 py-3 font-medium text-ae-text-muted first:pl-0 first:text-left" key={s}>{s}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr key={r.channel} className="border-t border-white/10">
          <th scope="row" className="py-4 pr-5 text-left font-medium">{channelLabel(r.channel)}</th>
          {[r.visit,r.sample,r.start,r.details,r.requests,conversion(r),r.first,r.paid,formatCents(r.fees??0)].map((v,i)=><td key={i} className="px-3 last:text-ae-primary">{v??0}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p className="rounded-xl border border-dashed border-white/15 px-5 py-6 text-sm text-ae-text-muted">No activity recorded for this period. The 30-day view includes today.</p>}
    <p className={muted}>The weekly view uses complete UTC days. Each tab counts once per step, channel and day. A tagged link replaces the entry source for up to 24 hours. Converted shows the share of requests made during this period that have been paid so far. Paid orders and fees use the payment date. Gross fees include buyer and seller fees before processing costs. Refunded orders are excluded.</p>
    <CampaignBuilder/>
    <details className="border-t border-white/10 pt-5">
      <summary className="cursor-pointer font-semibold text-ae-primary">Weekly report for Maria</summary>
      <p className="my-4 whitespace-pre-line text-sm leading-7">{brief}</p>
      <Copy text={brief} label="Copy weekly report"/>
    </details>
  </GlassCard>;
}
