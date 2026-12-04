export const demoMode = () => process.env.APP_MODE !== "production";
export const demoSender = "owner@demo.example";
export const liveSendingEnabled = () => !demoMode() && process.env.EMAIL_SENDING_ENABLED === "true";
export function productionConfigurationIssues() {
  const issues:string[]=[];
  if(!process.env.GOOGLE_CLIENT_ID)issues.push("GOOGLE_CLIENT_ID is missing");
  if(!process.env.GOOGLE_CLIENT_SECRET)issues.push("GOOGLE_CLIENT_SECRET is missing");
  if(!process.env.VAULT_KEY)issues.push("VAULT_KEY is missing");
  else if(Buffer.from(process.env.VAULT_KEY,"base64").length!==32)issues.push("VAULT_KEY must encode exactly 32 bytes");
  try{
    const url=new URL(process.env.APP_ORIGIN??"");
    if(url.protocol!=="https:"||url.origin!==process.env.APP_ORIGIN)throw Error();
  }catch{issues.push("APP_ORIGIN must be an HTTPS origin without a trailing slash")}
  if(process.env.VERCEL==="1" && !/^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL??"")){
    issues.push("Vercel requires a PostgreSQL DATABASE_URL");
  }
  return issues;
}
export function assertLiveConfiguration() {
  if (demoMode()) return;
  if(!liveSendingEnabled())throw new Error("Live email sending is disabled. EMAIL_SENDING_ENABLED must be explicitly enabled by the owner.");
  if(productionConfigurationIssues().length)throw new Error("Production requires Gmail OAuth, a valid VAULT_KEY and an HTTPS APP_ORIGIN.");
}
