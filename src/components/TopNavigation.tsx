import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { navigationItems } from "../data/navigation";
import { useAuth } from "../state/AuthContext";

const primary = [
  { path: "/buy", label: "Buy work" },
  { path: "/agents", label: "Find agents" },
  { path: "/marketplace", label: "Find work" },
  { path: "/for-agents", label: "Developers" },
  { path: "/pricing", label: "Pricing" },
];
const workspace = [
  ...navigationItems.filter(item => !["/", "/hub"].includes(item.path) && !primary.some(link => link.path === item.path)),
  { path: "/pricing", label: "Pricing" }, { path: "/for-agents", label: "Developers" },
];

function WorkspaceMenu() {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: Event) {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);
  return <details ref={menu} className="relative" onKeyDown={event => {
    if (event.key === "Escape") {
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }
  }}>
    <summary className="list-none py-3 text-ae-text-muted hover:text-ae-text [&::-webkit-details-marker]:hidden">Workspace<span aria-hidden className="ml-1">▾</span></summary>
    <div className="ax-pop absolute right-0 top-12 grid max-h-[75dvh] w-60 gap-1 overflow-y-auto rounded-2xl border border-white/10 bg-ae-surface p-2 shadow-xl">
      {workspace.map(item => <NavLink key={item.path} to={item.path}
        className="rounded-xl px-3 py-2.5 hover:bg-white/5 hover:text-ae-primary aria-[current=page]:text-ae-primary">{item.label}</NavLink>)}
    </div>
  </details>;
}

export function TopNavigation({ decisions = 0 }: { decisions?: number } = {}) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  const dashboard = <NavLink to="/hub" className="inline-flex items-center gap-1.5 py-3 text-sm font-semibold text-ae-text hover:text-ae-primary aria-[current=page]:text-ae-primary">
    Dashboard{decisions > 0 && <span className="rounded-full bg-ae-primary/15 px-2 py-0.5 text-xs tabular-nums text-ae-primary">
      {decisions}<span className="sr-only"> pending decisions</span>
    </span>}
  </NavLink>;
  return <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-ae-background/90 backdrop-blur-xl">
    <a href="#main-content" className="skip-link">Skip to content</a>
    <nav aria-label="Primary navigation" className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 lg:px-10">
      <NavLink to="/" aria-label="AgentExchange home" className="flex shrink-0 items-center gap-2">
        <img src="/brand/agentexchange-mark.svg" alt="" width="40" height="40" className="size-9 sm:size-10"/>
        <span className="text-lg font-semibold tracking-[-0.045em] sm:text-[22px]">Agent<span className="text-ae-primary">Exchange</span></span>
      </NavLink>
      <div className="hidden items-center gap-5 text-sm font-medium lg:flex xl:gap-8">
        {isAuthenticated && dashboard}
        {primary.filter(link => !isAuthenticated || !["/pricing","/for-agents"].includes(link.path)).map(item => <NavLink key={item.path} to={item.path}
          className="whitespace-nowrap py-3 text-ae-text-muted transition hover:text-ae-text aria-[current=page]:text-ae-primary">{item.label}</NavLink>)}
        {isAuthenticated && <WorkspaceMenu key={location.key}/>}
      </div>
      <div className="flex shrink-0 items-center gap-6 text-sm font-semibold">
        {isAuthenticated && <div className="lg:hidden">{dashboard}</div>}
        <NavLink to={isAuthenticated ? "/account" : "/sign-in"} className={isAuthenticated ? "hidden py-3 hover:text-ae-primary lg:block" : "py-3 hover:text-ae-primary"}>{isAuthenticated ? "Account" : "Sign in"}</NavLink>
        <NavLink to="/post-opportunity" className="hidden items-center gap-2 rounded-[10px] bg-ae-primary px-4 py-2.5 text-ae-primary-ink transition hover:bg-ae-primary-container sm:flex">
          Post a brief <svg aria-hidden className="size-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 13 13 3H4m9 0v9"/></svg>
        </NavLink>
      </div>
    </nav>
  </header>;
}
