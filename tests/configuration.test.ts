import {afterEach,describe,expect,it,vi} from "vitest";
import {assertLiveConfiguration,demoMode,liveSendingEnabled,productionConfigurationIssues} from "../services/mode";
import {configurationStatus} from "../services/configuration";
afterEach(()=>vi.unstubAllEnvs());
describe("workspace configuration safety",()=>{
 it("defaults to simulated email without making stored accounts fake",()=>{
  vi.stubEnv("APP_MODE",undefined);vi.stubEnv("EMAIL_SENDING_ENABLED",undefined);
  expect(demoMode()).toBe(true);expect(liveSendingEnabled()).toBe(false);
  expect(configurationStatus()).toMatchObject({persistentData:true,emailDelivery:"simulated",modeExplicit:false});
 });
 it("changing workspace mode alone cannot enable live sending",()=>{
  vi.stubEnv("APP_MODE","production");vi.stubEnv("EMAIL_SENDING_ENABLED",undefined);
  expect(demoMode()).toBe(false);expect(liveSendingEnabled()).toBe(false);
  expect(configurationStatus().workspaceLabel).toContain("sending disabled");
  expect(()=>assertLiveConfiguration()).toThrow(/disabled/);
 });
 it("requires an exact live send opt-in and valid production configuration",()=>{
  vi.stubEnv("APP_MODE","production");vi.stubEnv("EMAIL_SENDING_ENABLED","TRUE");
  expect(liveSendingEnabled()).toBe(false);
  vi.stubEnv("EMAIL_SENDING_ENABLED","true");vi.stubEnv("GOOGLE_CLIENT_ID","fixture");vi.stubEnv("GOOGLE_CLIENT_SECRET","fixture");vi.stubEnv("VAULT_KEY",Buffer.alloc(32,4).toString("base64"));vi.stubEnv("APP_ORIGIN","https://workspace.example.org");
  expect(productionConfigurationIssues()).toEqual([]);expect(()=>assertLiveConfiguration()).not.toThrow();
  vi.stubEnv("APP_ORIGIN","http://localhost:3000");expect(()=>assertLiveConfiguration()).toThrow(/HTTPS/);
  vi.stubEnv("APP_ORIGIN","https://workspace.example.org/");expect(productionConfigurationIssues()).not.toEqual([]);
 });
 it("does not expose configured secret values in diagnostics",()=>{
  vi.stubEnv("GOOGLE_CLIENT_SECRET","hidden-client-secret");vi.stubEnv("VAULT_KEY","invalid-key");vi.stubEnv("TAVILY_API_KEY","tvly-hidden-api-key");
  const status=configurationStatus();expect(status.configured.googleClientSecret).toBe(true);expect(status.configured.search).toBe(true);
  expect(JSON.stringify(status)).not.toContain("hidden-client-secret");expect(JSON.stringify(status)).not.toContain("invalid-key");expect(JSON.stringify(status)).not.toContain("tvly-hidden-api-key");
  expect(status.productionIssues).toContain("VAULT_KEY must encode exactly 32 bytes");
 });
 it("surfaces Vercel PostgreSQL requirement and OAuth callback URI cleanly",()=>{
  vi.stubEnv("VERCEL","1");
  vi.stubEnv("DATABASE_URL","file:./data/leadengine.db");
  vi.stubEnv("APP_ORIGIN","https://workspace.example.org");
  const status=configurationStatus();
  expect(status.localBackupSupported).toBe(false);
  expect(status.workerMode).toBe("external-worker");
  expect(status.oauthCallbackUrl).toBe("https://workspace.example.org/api/google/callback");
  expect(status.productionIssues).toContain("Vercel requires a PostgreSQL DATABASE_URL");
 });
});
