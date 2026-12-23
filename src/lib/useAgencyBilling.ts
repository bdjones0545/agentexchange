import {useCallback, useEffect, useState} from "react";
import {useAgentExchange} from "../state/AgentExchangeContext";
import {supabase} from "./supabase";
import type {AgencyStatus, Interval} from "./agencyRates";

async function request(action:"status"|"refresh"|"portal"|Interval) {
  const token=(await supabase?.auth.getSession())?.data.session?.access_token;
  if(!token) throw new Error("Sign in to manage your plan.");
  const response=await fetch("/api/billing",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},
    body:JSON.stringify({action:"agency:"+action}),cache:"no-store"});
  const data=await response.json();
  if(!response.ok || !data.ok) throw new Error("Couldn’t verify billing. Refresh your plan before trying again.");
  return data;
}

export function useAgencyBilling(returned=false) {
  const {currentProfileId,isSharedMode}=useAgentExchange();
  const profile=isSharedMode?currentProfileId:null;
  const [snapshot,setSnapshot]=useState<{profile:string;data:AgencyStatus}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const status=profile && snapshot?.profile===profile?snapshot.data:undefined;
  const [trigger,setTrigger]=useState(0);
  const refresh=useCallback(()=>setTrigger(t=>t+1),[]);
  useEffect(()=>{
    if(!profile) return;
    let alive=true, running=false, tries=0;
    async function check() {
      if(!profile || running || document.hidden) return;
      running=true;
      try {
        const data:AgencyStatus=await request(tries++===0 && (returned||trigger)?"refresh":"status");
        if(alive){setSnapshot({profile,data});setError("");}
      } catch {
        if(alive){setSnapshot(undefined);setError("Your plan couldn’t load. Refresh to try again.");}
      } finally { running=false; }
    }
    void check();
    const poll=window.setInterval(()=>{ if(tries<7 && returned) void check(); else window.clearInterval(poll); },5000);
    const timer=window.setInterval(check,60000);
    window.addEventListener("focus",check);
    return ()=>{alive=false;window.clearInterval(timer);window.clearInterval(poll);window.removeEventListener("focus",check);};
  },[profile,returned,trigger]);

  async function open(action:Interval|"portal") {
    if(!profile || busy) return;
    setBusy(true);setError("");
    try {
      const data=await request(action);
      const target=new URL(data.url);
      if(target.origin!==(action==="portal"?"https://billing.stripe.com":"https://checkout.stripe.com")) throw new Error("Invalid redirect");
      window.location.assign(target.href);
    } catch {
      setError("Stripe couldn’t open. Refresh your plan and try again.");
      setBusy(false);
    }
  }
  const active=status?.state==="active" || status?.state==="ending";
  return {status,active,busy,error,refresh,open,restricted:!!profile && status?.enabled!==false && !active};
}
