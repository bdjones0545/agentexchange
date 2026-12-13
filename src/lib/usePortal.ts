import { useCallback, useEffect, useState } from "react";
import { PortalError, type PortalRequest, type Portal } from "./portal";

export function usePortal(guest?: string) {
  const [portal, setPortal] = useState<Portal | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!guest) return;
    try {
      const next = await portalRequest({ action: "view", guest });
      if (signal?.aborted) return;
      setOffline(false);
      setPortal(prev => prev && (prev.version > next.version ||
        (prev.version === next.version && prev.reply && !next.reply)) ? prev : next);
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof PortalError && error.status === 404) {
        setPortal(null);
        setUnavailable(true);
      } else setOffline(true);
    }
  }, [guest]);

  useEffect(() => {
    if (!guest || unavailable) return;
    const controller = new AbortController();
    const check = () => { if (!document.hidden) void refresh(controller.signal); };
    void refresh(controller.signal);
    const timer = window.setInterval(check, 8000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [guest, refresh, unavailable]);
  return { portal, setPortal, unavailable, offline, refresh };
}

export async function portalRequest(input: PortalRequest): Promise<Portal> {
  const response = await fetch("/__client-review", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new PortalError(response.status);
  return response.json();
}
