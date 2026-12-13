import { useEffect, useState } from "react";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { changePlan, hasAgency, planKey, readPlan, type AgencyAction, type Plan } from "./agency";

export function useAgencyPlan() {
  const { currentProfileId, isSharedMode } = useAgentExchange();
  const profile = import.meta.env.DEV && import.meta.env.MODE === "agency-demo" && !isSharedMode && typeof window !== "undefined" &&
    ["127.0.0.1", "localhost"].includes(window.location.hostname) ? currentProfileId : null;
  const [snapshot, setSnapshot] = useState<{ profile: string; plan: Plan }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const plan = snapshot?.profile === profile ? snapshot.plan : undefined;

  function refresh() {
    if (!profile) return;
    try {
      const updated = readPlan(localStorage, profile);
      setSnapshot(prev => prev?.profile === profile && JSON.stringify(prev.plan) === JSON.stringify(updated) ?
        prev : { profile, plan: updated });
    } catch {
      setSnapshot(undefined);
      setError("Can't read your plan. Check browser storage and reload.");
    }
  }
  useEffect(() => {
    if (!profile) return;
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [profile]);

  async function act(expected: Plan, action: AgencyAction) {
    if (!profile || busy) return false;
    setError("");
    setBusy(true);
    try {
      const next = await navigator.locks.request(planKey(profile), () =>
        changePlan(localStorage, profile, expected, action));
      setSnapshot({ profile, plan: next });
      return true;
    } catch {
      setError("Couldn't apply this change. Check your current plan and browser storage, then try again.");
      refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { profile, plan, agency: !!plan && hasAgency(plan), error, busy, act };
}
