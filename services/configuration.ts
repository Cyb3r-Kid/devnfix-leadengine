import { existsSync, statSync } from "node:fs";
import { databaseUrl, isPostgresUrl } from "./db";
import { demoMode, liveSendingEnabled, productionConfigurationIssues } from "./mode";
import { isBackgroundWorkerEnabled } from "./background";

function checkLocalVaultAvailable(): boolean {
  if (process.env.VERCEL === "1") return false;
  try {
    return existsSync("data/vault.key") && statSync("data/vault.key").size === 32;
  } catch {
    return false;
  }
}

// Safe to return only to authenticated workspace users: no credentials or token values.
export function configurationStatus() {
  const demo = demoMode();
  const url = databaseUrl();
  const postgres = isPostgresUrl(url);
  const vercel = process.env.VERCEL === "1";
  const localBackupSupported = !vercel && url.startsWith("file:");
  const appOrigin = process.env.APP_ORIGIN || "http://localhost:3000";

  return {
    mode: demo ? "demo" : "production",
    modeExplicit: Boolean(process.env.APP_MODE),
    workspaceLabel: demo
      ? "Local workspace · simulated email"
      : liveSendingEnabled()
        ? "Production workspace · sending enabled"
        : "Production workspace · sending disabled",
    emailDelivery: demo ? "simulated" : liveSendingEnabled() ? "enabled" : "disabled",
    persistentData: true,
    storage: postgres ? "PostgreSQL database" : url.startsWith("file:") ? "SQLite on disk" : "Configured database",
    workerMode: isBackgroundWorkerEnabled() ? "external-worker" : "in-request",
    localBackupSupported,
    oauthCallbackUrl: appOrigin.replace(/\/+$/, "") + "/api/google/callback",
    localVaultAvailable: checkLocalVaultAvailable(),
    productionIssues: productionConfigurationIssues(),
    configured: {
      googleClientId: !!process.env.GOOGLE_CLIENT_ID,
      googleClientSecret: !!process.env.GOOGLE_CLIENT_SECRET,
      vaultKey: !!process.env.VAULT_KEY,
      workerSecret: !!process.env.WORKER_SECRET && process.env.WORKER_SECRET.length >= 32,
      search: !!process.env.BRAVE_SEARCH_API_KEY,
      verification: !!process.env.HUNTER_API_KEY,
      openai: !!(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL),
    },
  };
}
