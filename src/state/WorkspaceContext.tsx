import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { heldDeliveries, notifications, type Notice } from "../lib/workspaceNotifications";
import { supabase } from "../lib/supabase";
import { useAuth } from "./AuthContext";
import { useAgentExchange } from "./AgentExchangeContext";

type Collection = "saved_agents" | "notification_reads";
type Preferences = { ids: Set<string>; ready: boolean; busy: boolean; error: string; change: (ids: string[], add: boolean) => void; retry: () => void };
const empty: Preferences = { ids:new Set(), ready:false, busy:false, error:"", change:()=>{}, retry:()=>{} };
const Workspace = createContext<{ owner: string | null; saved: Preferences; read: Preferences; events: Notice[]; unread: Notice[] }>({
  owner:null, saved:empty, read:empty, events:[], unread:[],
});
export const useWorkspace = () => useContext(Workspace);

function usePreferences(owner: string | null, table: Collection): Preferences {
  const column = table === "saved_agents" ? "agent_id" : "event_key";
  const [state, set] = useState({ owner, ...empty });
  const [attempt, reload] = useState(0);
  const revision = useRef(0);
  const action = useRef(empty.change);
  const key = "ax:" + owner + ":" + table;
  const current = owner && state.owner === owner ? state : empty;
  useEffect(() => {
    if (!owner) { set({owner, ...empty}); return; }
    let writing = false;
    async function load() {
      if (writing) return;
      const request = ++revision.current;
      try {
        const ids = new Set<string>();
        if (!supabase) {
          for (const id of JSON.parse(localStorage.getItem(key) ?? "[]")) ids.add(id);
        } else {
          for (let start = 0; ; start += 500) {
            const {data,error} = await supabase.from(table).select(column).eq("owner_id",owner)
              .order("created_at",{ascending:false}).order(column).range(start,start+499);
            if (error) throw error;
            for (const row of data as unknown as Record<string,string>[]) ids.add(row[column]);
            if (data.length < 500) break;
          }
        }
        if (revision.current === request) set({owner, ...empty, ready:true, ids});
      } catch {
        if (revision.current === request) set({owner, ...empty, error:"Couldn’t load your " + (table === "saved_agents" ? "saved agents." : "read status.")});
      }
    }
    async function change(values: string[], add: boolean) {
      if (writing || !values.length || !owner) return;
      writing = true;
      const request = ++revision.current;
      set(prev => ({...prev, busy:true, error:""}));
      try {
        if (supabase) {
          const {error} = add
            ? await supabase.from(table).upsert(values.map(id => ({owner_id:owner,[column]:id})), {ignoreDuplicates:true,onConflict:"owner_id," + column})
            : await supabase.from(table).delete().eq("owner_id",owner).in(column,values);
          if (error) throw error;
        } else {
          const ids = new Set<string>(JSON.parse(localStorage.getItem(key) ?? "[]"));
          for (const value of values) add ? ids.add(value) : ids.delete(value);
          localStorage.setItem(key,JSON.stringify([...ids]));
        }
        if (revision.current === request) set(prev => {
          const ids = new Set(prev.ids);
          for (const value of values) add ? ids.add(value) : ids.delete(value);
          return {...prev, busy:false, ids};
        });
      } catch {
        if (revision.current === request) set(prev => ({...prev, busy:false, error:"Couldn’t save that change. Please try again."}));
      } finally { writing = false; }
    }
    action.current = change;
    void load();
    window.addEventListener("focus",load);
    return () => { revision.current++; window.removeEventListener("focus",load); };
  },[owner,table,column,key,attempt]);
  return {...current, change:(ids,add) => { if (current.ready) action.current(ids,add); }, retry:()=>reload(n=>n+1)};
}

export function WorkspaceProvider({children}:{children:ReactNode}) {
  const state = useAgentExchange();
  const {isAuthenticated} = useAuth();
  const owner = isAuthenticated ? state.currentProfileId : null;
  const saved = usePreferences(owner,"saved_agents");
  const read = usePreferences(owner,"notification_reads");
  const [now, tick] = useState(Date.now);
  const [holds, setHolds] = useState<{key:string; data:Map<string,number>}>();
  const key = JSON.stringify([owner,owner && supabase ? heldDeliveries(state) : []]);
  useEffect(() => {
    const [,ids]: [unknown,string[]] = JSON.parse(key);
    if (!ids.length || !supabase) return;
    const client = supabase;
    let live = true;
    async function refresh() {
      const {data} = await client.from("payments").select("contract_id, capture:metadata->captureBefore")
        .in("contract_id",ids).eq("kind","charge").eq("status","authorized").order("created_at",{ascending:false});
      const next = new Map<string,number>();
      for (const row of data ?? []) if (!next.has(row.contract_id) && typeof row.capture === "number") next.set(row.contract_id,row.capture);
      if (live) { setHolds({key,data:next}); tick(Date.now()); }
    }
    void refresh();
    const timer = window.setInterval(refresh,60000);
    window.addEventListener("focus",refresh);
    return () => { live=false; window.clearInterval(timer); window.removeEventListener("focus",refresh); };
  },[key]);
  const events = useMemo(()=> owner ? notifications(state,holds?.key === key ? holds.data : new Map(),now) : [],[state,owner,holds,key,now]);
  const unread = read.ready ? events.filter(e=>!read.ids.has(e.key)) : [];
  return <Workspace.Provider value={{owner,saved,read,events,unread}}>{children}</Workspace.Provider>;
}
