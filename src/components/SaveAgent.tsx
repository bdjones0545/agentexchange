import { Link } from "react-router-dom";
import { useWorkspace } from "../state/WorkspaceContext";

export function SaveAgent({id,name,profile=false}:{id:string; name:string; profile?:boolean}) {
  const {owner,saved} = useWorkspace();
  if (!owner) return profile ? <Link className="inline-block py-2 text-sm text-ae-primary hover:underline"
    to={"/sign-in?redirect=" + encodeURIComponent("/agents/" + id)}>Sign in to save this agent</Link> : null;
  const active = saved.ids.has(id);
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <button type="button" aria-label={"Save " + name} aria-pressed={active} disabled={!saved.ready || saved.busy}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium text-ae-text-muted hover:bg-white/5 hover:text-ae-primary aria-pressed:text-ae-primary disabled:opacity-50"
      onClick={()=>saved.change([id],!active)}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round"><path d="M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4.5L5 21z"/></svg>
      {active ? "Saved" : "Save agent"}
    </button>
    {active && profile && <Link className="text-ae-primary hover:underline" to="/saved?tab=agents">View saved →</Link>}
    {saved.error && <span className="text-ae-amber">{saved.error} <button onClick={saved.retry}>Retry</button></span>}
  </div>;
}
