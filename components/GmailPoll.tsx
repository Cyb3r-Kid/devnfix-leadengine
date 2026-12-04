"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function GmailPoll() {
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    let active = false;
    async function poll() {
      if (active || document.hidden) return;
      active = true;
      try {
        const result = await fetch("/api/google/sync",{method:"POST", signal:controller.signal});
        const data = await result.json();
        if (controller.signal.aborted) return;
        if (!result.ok) {
          window.dispatchEvent(new CustomEvent("gmail-sync-status",{detail:data.error || "Gmail sync failed."}));
        } else if (data.queued) {
          window.dispatchEvent(new CustomEvent("gmail-sync-status",{detail:""}));
        } else {
          window.dispatchEvent(new CustomEvent("gmail-sync-status",{detail:""}));
          if (data.added) router.refresh();
        }
      } catch {
        if (!controller.signal.aborted) window.dispatchEvent(new CustomEvent("gmail-sync-status",{detail:"Gmail sync interrupted."}));
      } finally { active = false; }
    }
    void poll();
    const timer = setInterval(poll,120_000);
    document.addEventListener("visibilitychange",poll);
    return () => { clearInterval(timer); controller.abort(); document.removeEventListener("visibilitychange",poll); };
  },[router]);
  return null;
}
