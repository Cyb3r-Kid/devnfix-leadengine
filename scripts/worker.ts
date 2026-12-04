import "dotenv/config";
import { db, isPostgresUrl } from "../services/db";
import { runWorkerPass } from "../services/background";
import { demoMode } from "../services/mode";

function validateWorkerEnvironment() {
  if (!demoMode()) {
    const key = process.env.VAULT_KEY;
    if (!key || Buffer.from(key, "base64").length !== 32) {
      throw new Error("VAULT_KEY encoding 32 bytes is required before starting the production worker.");
    }
  }
  if (process.env.VERCEL === "1" && !isPostgresUrl()) {
    throw new Error("PostgreSQL DATABASE_URL is required in hosted worker mode.");
  }
}

async function main() {
  validateWorkerEnvironment();
  const once = process.argv.includes("--once");
  const rawInterval = Number(process.env.WORKER_INTERVAL_MS || 5000);
  const intervalMs = Number.isFinite(rawInterval)
    ? Math.max(1000, Math.min(60000, Math.floor(rawInterval)))
    : 5000;

  let stopping = false;
  let waitTimer: NodeJS.Timeout | undefined;
  let wakeWaiter: (() => void) | undefined;

  const stop = () => {
    stopping = true;
    if (waitTimer) clearTimeout(waitTimer);
    wakeWaiter?.();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    do {
      try {
        const summary = await runWorkerPass();
        if (once || summary.tasksProcessed > 0 || summary.queue.processed > 0) {
          console.log(
            new Date().toISOString(),
            JSON.stringify({
              tasksProcessed: summary.tasksProcessed,
              queueProcessed: summary.queue.processed,
              queueReason: "reason" in summary.queue ? summary.queue.reason : undefined,
            })
          );
        }
      } catch (error) {
        console.error(
          new Date().toISOString(),
          "Worker pass failed:",
          error instanceof Error ? error.message : "Unknown error"
        );
        if (once) process.exitCode = 1;
      }

      if (once || stopping) break;
      await new Promise<void>(resolve => {
        wakeWaiter = resolve;
        waitTimer = setTimeout(resolve, intervalMs);
      });
      wakeWaiter = undefined;
    } while (!stopping);
  } finally {
    await db.$disconnect();
  }
}

main().catch(async error => {
  console.error(error instanceof Error ? error.message : String(error));
  try {
    await db.$disconnect();
  } catch {
    // Ignore disconnect errors during fatal startup exit.
  }
  process.exit(1);
});
