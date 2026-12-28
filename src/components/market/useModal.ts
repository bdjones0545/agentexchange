import { useLayoutEffect, useRef } from "react";

// Show the native dialog before paint. React can detach it before the browser
// restores focus, so remember the opener when we have one on this page.
export function useModal(open = true, headingId?: string) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current;
    if (!open || !modal) return;
    const opener = document.activeElement;
    modal.showModal();
    if (headingId) document.getElementById(headingId)?.focus({preventScroll:true});
    return () => {
      modal.close();
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body)
        opener.focus({preventScroll:true});
    };
  }, [open, headingId]);
  return ref;
}
