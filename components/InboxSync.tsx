"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
export function InboxSync() {
  const [notice,setNotice] = useState(""), [busy,setBusy] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const update = (event: Event) => setNotice((event as CustomEvent<string>).detail);
    window.addEventListener("gmail-sync-status",update);
    return () => window.removeEventListener("gmail-sync-status",update);
  },[]);
  async function sync() {
    setBusy(true);
    try {
      const response = await fetch("/api/google/sync",{method:"POST"});
      const result = await response.json();
      setNotice(response.ok ? `Inbox updated · ${result.added} new messages` : result.error);
      if (response.ok) router.refresh();
    } catch { setNotice("Could not reach the local server."); }
    finally { setBusy(false); }
  }
  return <div><button type="button" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync inbox"}</button> <span role="status">{notice}</span></div>;
}
