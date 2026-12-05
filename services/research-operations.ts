import {z} from "zod";
import {db} from "./db";
import {discoverBusinesses,isAcceptablePublicBusinessEmail,suggestNiche} from "./discovery";
import {importCsv,leadInput,saveLead,url} from "./prospects";
import {analyzeWebsite,verifyEmail} from "./research";
const field = z.string().trim().min(1).max(150);
const marketListField = z.string().trim().min(1).max(300);
const optionalMarketList = z.string().trim().max(300).optional();
const optionalField = z.string().trim().max(150).optional();
const discoveryCandidateInput = z.object({
  name: z.string().trim().min(1).max(200),
  industry: z.string().trim().max(200).default(""),
  country: z.string().trim().max(200).default(""),
  city: z.string().trim().max(200).default(""),
  website: z.union([url, z.literal("")]).default(""),
  websiteStatus: z.enum(["Unverified","No website found","No verified website","Website found","Official website","Uncertain"]).default("Unverified"),
  websiteEvidence: z.string().trim().max(1000).default(""),
  publicEmail: z.union([z.email(), z.literal("")]).default(""),
  email: z.union([z.email(), z.literal("")]).default(""),
  emailVerificationStatus: z.enum(["Discovered","Unverified","Verified","Invalid","None"]).default("None"),
  emailSourceUrl: z.union([url, z.literal("")]).default(""),
  emailEvidence: z.string().trim().max(1000).default(""),
  sourceUrl: z.union([url, z.literal("")]).default(""),
  sourceUrls: z.array(url).max(20).default([]),
  summary: z.string().trim().max(1000).default(""),
  method: z.string().trim().max(200).default("Tavily Search"),
});
export const researchCommands = z.discriminatedUnion("action", [
  z.object({action:z.literal("discover"),industry:field,country:marketListField,city:optionalMarketList,businessName:optionalField,target:z.coerce.number().int().min(1).max(100)}),
  z.object({action:z.literal("saveCandidate"),candidate:discoveryCandidateInput}),
  z.object({action:z.literal("csv"),csv:z.string().min(1).max(1_000_000)}),
  z.object({action:z.literal("audit"),leadId:field}),
  z.object({action:z.literal("contact"),leadId:field,auditId:field,email:z.email().max(254)}),
  z.object({action:z.literal("verify"),contactId:field}),
  z.object({action:z.literal("saveNiche"),industry:field,country:field}),
  z.object({action:z.literal("campaign"),industry:field,country:field}),
  z.object({action:z.literal("suggest"),industry:field,country:field})
]);
export class InputError extends Error {}

export async function runResearch(input:z.infer<typeof researchCommands>){
    switch(input.action){
      case "discover": {
        const candidates=await discoverBusinesses(input);
        return ({candidates});
      }
      case "saveCandidate": {
        const raw=input.candidate;
        const email=(raw.publicEmail||raw.email||"").trim().toLowerCase();
        const emailSourceUrl=raw.emailSourceUrl||raw.sourceUrl||raw.sourceUrls[0]||"";
        if(email){
          if(raw.emailVerificationStatus==="Invalid")throw new InputError("Invalid email addresses cannot be saved as qualified contacts.");
          if(!emailSourceUrl || !raw.emailEvidence || !isAcceptablePublicBusinessEmail(email)){
            throw new InputError("Discovered emails require a valid public business address, source URL, and evidence.");
          }
        }
        const websiteStatus=raw.websiteStatus;
        const website=["Website found","Official website"].includes(websiteStatus)?raw.website:"";
        const notes=[raw.websiteEvidence,email && raw.emailEvidence ? "Email evidence: "+raw.emailEvidence : "",raw.summary].filter(Boolean).join(" | ").slice(0,5000);
        const extraSources=raw.sourceUrls.map(u=>({method:"Tavily Search",url:u}));
        const candidate=leadInput.parse({
          name:raw.name,
          industry:raw.industry,
          country:raw.country,
          city:raw.city,
          website,
          websiteStatus,
          notes,
          email,
          // Never allow client submissions to skip verification and claim Valid status.
          emailStatus:email ? (raw.emailVerificationStatus==="Unverified" ? "Unverified" : "Discovered") : "Unverified",
          emailType:email ? "Business role" : "Business",
          emailEvidence:email ? raw.emailEvidence : "",
          sourceUrl:emailSourceUrl || raw.sourceUrl || raw.sourceUrls[0] || "",
          method:"Tavily Search",
          extraSources,
        });
        const lead=await db.$transaction(async t=>{
          const saved=await saveLead(t,candidate);
          await t.auditLog.create({data:{action:"Search candidate reviewed",entityId:saved.id,detail:(websiteStatus+(email?" · "+email:"")).slice(0,500)}});
          return saved;
        });
        return ({message:"Saved "+lead.name+" to Prospects."});
      }
      case "csv": return ({message:"Imported "+await importCsv(input.csv)+" rows."});
      case "audit": {
        const lead=await db.businessLead.findFirst({where:{id:input.leadId,archived:false}});
        if(!lead?.website)throw new InputError("Select an active prospect with a website.");
        const result=await analyzeWebsite(lead.website);
        await db.$transaction([db.websiteAudit.create({data:{leadId:lead.id,result:JSON.stringify(result)}}),db.auditLog.create({data:{entityId:lead.id,action:"Website audited",detail:result.url}})]);
        return ({message:"Website findings saved."});
      }
      case "contact": {
        await db.$transaction(async tx=>{
          const audit=await tx.websiteAudit.findFirst({where:{id:input.auditId,leadId:input.leadId,lead:{archived:false}}});
          if(!audit)throw new InputError("Audit not found.");
          const result=JSON.parse(audit.result);
          if(!Array.isArray(result.emails) || !result.emails.includes(input.email))throw new InputError("Address was not recorded by this audit.");
          const existing=await tx.contact.upsert({where:{email:input.email},update:{},create:{email:input.email,leadId:input.leadId,sourceUrl:result.url,method:"Public website audit",type:"Business role"}});
          if(existing.leadId!==input.leadId)throw new InputError("This address belongs to a different prospect.");
          await tx.businessLead.updateMany({where:{id:input.leadId,status:"Missing contact"},data:{status:"New"}});
          await tx.auditLog.create({data:{action:"Public contact reviewed",entityId:input.leadId,detail:result.url}});
        });
        return ({message:"Contact and collection source saved."});
      }
      case "verify": {
        const contact=await db.contact.findUnique({where:{id:input.contactId}});
        if(!contact)throw new InputError("Contact not found.");
        const check=await verifyEmail(contact.email);
        const status=await db.$transaction(async tx=>{
          const suppressed=await tx.suppressionRecord.findUnique({where:{email:contact.email}});
          const status=suppressed?"Suppressed":check.status;
          const update=await tx.contact.updateMany({where:{id:contact.id,email:contact.email},data:{status,provider:check.method,verifiedAt:new Date(check.verifiedAt)}});
          if(update.count!==1)throw new InputError("Contact changed during verification. Please retry.");
          await tx.enrichmentRecord.create({data:{contactId:contact.id,result:status,provider:check.method,detail:check.detail}});
          await tx.auditLog.create({data:{entityId:contact.leadId,action:"Contact verified",detail:status+" / "+check.method}});
          return status;
        });
        return ({message:status+" · "+check.detail});
      }
      case "saveNiche": {
        await db.niche.upsert({where:{name:input.industry},update:{country:input.country},create:{name:input.industry,country:input.country}});
        return ({message:"Niche saved."});
      }
      case "campaign": {
        const campaign=await db.campaign.create({data:{name:input.industry+" · "+input.country,industry:input.industry,country:input.country,status:"Draft"}});
        return ({message:"Created draft campaign "+campaign.name+"."});
      }
      case "suggest": {
        const suggestion=await suggestNiche(input.industry,input.country);
        return ({message:suggestion.aiSuggestion ? "Gemini suggestion: "+suggestion.aiSuggestion : "Gemini is unavailable. The rule-based review questions are shown below."});
      }
    }
}
