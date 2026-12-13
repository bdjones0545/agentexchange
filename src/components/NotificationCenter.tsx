import { useState } from "react";
import { Link } from "react-router-dom";
import { useWorkspace } from "../state/WorkspaceContext";
import { PageHeader } from "./PageHeader";

const when = (date: string | number) => new Date(date).toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"});
const action = "min-h-11 rounded-lg px-3 text-sm font-medium text-ae-primary hover:bg-ae-primary/10 disabled:opacity-50";

export function NotificationCenter() {
  const {events,read,unread} = useWorkspace();
  const [onlyUnread,filter] = useState(false);
  const [limit,show] = useState(30);
  const items = onlyUnread ? unread : events;
  return <section className="mx-auto max-w-4xl space-y-6">
    <Link to="/hub" className="text-sm text-ae-primary hover:underline">← Dashboard</Link>
    <PageHeader eyebrow="Your workspace" title="Notifications" description="Messages, deliveries, payment reminders and requests for your work."/>
    {read.error && <p role="alert">{read.error} <button className={action} onClick={read.retry}>Retry</button></p>}
    {!read.ready && !read.error && <p role="status">Loading notifications…</p>}
    {read.ready && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-xl border border-white/10 bg-ae-surface/70 p-1">
          {["All","Unread"].map((name,i)=><button key={name} aria-pressed={onlyUnread === Boolean(i)}
            className={action + " text-ae-text-muted aria-pressed:bg-ae-primary/15 aria-pressed:text-ae-primary"}
            onClick={()=>{filter(Boolean(i));show(30);}}>{name} · {i ? unread.length : events.length}</button>)}
        </div>
        {!!unread.length && <button className={action} disabled={read.busy} onClick={()=>read.change(unread.map(e=>e.key),true)}>Mark all as read</button>}
      </div>
      {items.length ? <ul className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-ae-surface/60">
        {items.slice(0,limit).map(e=>{
          const seen = read.ids.has(e.key);
          return <li key={e.key} className={"flex flex-wrap items-center gap-x-4 px-4 py-3 sm:px-6 " + (seen ? "" : "bg-ae-primary/[0.045]")}>
            <Link to={e.href} onClick={()=>{if(!seen) read.change([e.key],true);}}
              className="group flex min-w-0 flex-[1_1_22rem] gap-3 py-2 [overflow-wrap:anywhere]">
              <span aria-hidden className={"mt-2 size-2 shrink-0 rounded-full " + (seen ? "bg-white/15" : "bg-ae-primary")}/>
              <div>
                <p className="font-semibold group-hover:text-ae-primary">{e.title} <span aria-hidden className="text-ae-primary">↗</span></p>
                <p className="mt-1 text-sm text-ae-text-muted">{e.detail}</p>
                {e.deadline ? <p className="mt-2 text-sm text-ae-amber">Review before {when(e.deadline)}</p> :
                  <time className="mt-2 block text-xs text-ae-text-muted" dateTime={e.date}>{when(e.date)}</time>}
              </div>
            </Link>
            <button className={action + " ml-auto"} disabled={read.busy} onClick={()=>read.change([e.key],!seen)}>{seen ? "Mark unread" : "Mark read"}</button>
          </li>;
        })}
      </ul> : <div role="status" className="rounded-2xl border border-dashed border-white/15 py-16 text-center">
        <h2 className="text-xl font-semibold">{onlyUnread ? "You’re all caught up." : "No notifications yet"}</h2>
        <Link className="mt-4 inline-block text-ae-primary" to="/hub">View dashboard →</Link>
      </div>}
      {items.length > limit && <button className={action} onClick={()=>show(limit+30)}>Show more</button>}
    </>}
  </section>;
}
