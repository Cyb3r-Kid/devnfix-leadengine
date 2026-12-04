import {existsSync,statSync} from "node:fs";
import {demoMode,liveSendingEnabled,productionConfigurationIssues} from "./mode";

// Safe to return only to authenticated workspace users: no credentials or token values.
export function configurationStatus(){
 const demo=demoMode();
 return {
  mode:demo?"demo":"production",
  modeExplicit:Boolean(process.env.APP_MODE),
  workspaceLabel:demo?"Local workspace · simulated email":liveSendingEnabled()?"Production workspace · sending enabled":"Production workspace · sending disabled",
  emailDelivery:demo?"simulated":liveSendingEnabled()?"enabled":"disabled",
  persistentData:true,
  storage:(process.env.DATABASE_URL??"file:./data/leadengine.db").startsWith("file:")?"SQLite on disk":"Configured database",
  localVaultAvailable:existsSync("data/vault.key")&&statSync("data/vault.key").size===32,
  productionIssues:productionConfigurationIssues(),
  configured:{googleClientId:!!process.env.GOOGLE_CLIENT_ID,googleClientSecret:!!process.env.GOOGLE_CLIENT_SECRET,vaultKey:!!process.env.VAULT_KEY,workerSecret:!!process.env.WORKER_SECRET&&process.env.WORKER_SECRET.length>=32,search:!!process.env.BRAVE_SEARCH_API_KEY,verification:!!process.env.HUNTER_API_KEY,openai:!!(process.env.OPENAI_API_KEY&&process.env.OPENAI_MODEL)},
 };
}
