"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readApiResult } from "../services/task-client";

export function InboxSync() {
  const [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const update = (event: Event) => setNotice((event as CustomEvent<string>).detail);
    window.addEventListener("gmail-sync-status", update);
    return () => window.removeEventListener("gmail-sync-status", update);
  }, []);
  async function sync() {
    setBusy(true);
    try {
      const response = await fetch("/api/google/sync", { method: "POST" });
      const result = await readApiResult<{ added?: number; queued?: boolean; message?: string }>(response);
      setNotice(
        result.queued
          ? result.message || "Gmail sync queued for background worker."
          : `Inbox updated · ${result.added ?? 0} new messages`
      );
      if (!result.queued) router.refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button type="button" disabled={busy} onClick={sync}>
        {busy ? "Syncing…" : "Sync inbox"}
      </button>{" "}
      <span role="status">{notice}</span>
    </div>
  );
}
