import { NextResponse } from "next/server";
import { z } from "zod";
import { assertOrigin, requireOwner } from "@/services/auth";
import { db } from "@/services/db";
import { discoverBusinesses, suggestNiche } from "@/services/discovery";
import { importCsv, leadInput, saveLead } from "@/services/prospects";
import { analyzeWebsite, verifyEmail } from "@/services/research";

export const runtime = "nodejs";
const field = z.string().trim().min(1).max(150);
const optionalField = z.string().trim().max(150).optional();
const commands = z.discriminatedUnion("action", [
  z.object({action:z.literal("discover"),industry:field,country:field,city:optionalField,businessName:optionalField,target:z.coerce.number().int().min(1).max(100)}),
  z.object({action:z.literal("saveCandidate"),candidate:leadInput}),
  z.object({action:z.literal("csv"),csv:z.string().min(1).max(1_000_000)}),
  z.object({action:z.literal("audit"),leadId:field}),
  z.object({action:z.literal("contact"),leadId:field,auditId:field,email:z.email().max(254)}),
  z.object({action:z.literal("verify"),contactId:field}),
  z.object({action:z.literal("saveNiche"),industry:field,country:field}),
  z.object({action:z.literal("campaign"),industry:field,country:field}),
  z.object({action:z.literal("suggest"),industry:field,country:field})
]);
class InputError extends Error {}
const rate=new Map<string,{start:number;count:number}>();
export async function POST(req:Request) {
  try{ assertOrigin(req); }catch{return NextResponse.json({error:"Invalid request origin."},{status:403});}
  const user=await requireOwner().catch(()=>null);
  if(!user)return NextResponse.json({error:"Sign in to continue."},{status:401});
  const length=Number(req.headers.get("content-length"));
  if(length>1_200_000)return NextResponse.json({error:"Request size exceeds the limit."},{status:413});
  const raw=await req.text();if(raw.length>1_200_000)return NextResponse.json({error:"Request too large."},{status:413});
  const parsed=commands.safeParse((()=>{try{return JSON.parse(raw)}catch{return null}})());
  if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message ?? "Check the form."},{status:400});
  const input=parsed.data;
  try {
    if(["discover","verify","audit","suggest"].includes(input.action)){
      const window=rate.get(user.id);
      if(!window || Date.now()-window.start>60000)rate.set(user.id,{start:Date.now(),count:1});
      else if(++window.count>12)return NextResponse.json({error:"Research request limit reached. Try again in one minute."},{status:429});
    }
    switch(input.action){
      case "discover": {
        const candidates=await discoverBusinesses(input);
        return NextResponse.json({candidates});
      }
      case "saveCandidate": {
        const candidate={...input.candidate,email:"",method:"Brave Search"};
        const lead=await db.$transaction(async t=>{
          const saved=await saveLead(t,candidate);
          await t.auditLog.create({data:{action:"Search candidate reviewed",entityId:saved.id}});
          return saved;
        });
        return NextResponse.json({message:"Saved "+lead.name+" to Prospects."});
      }
      case "csv": return NextResponse.json({message:"Imported "+await importCsv(input.csv)+" rows."});
      case "audit": {
        const lead=await db.businessLead.findFirst({where:{id:input.leadId,archived:false}});
        if(!lead?.website)throw new InputError("Select an active prospect with a website.");
        const result=await analyzeWebsite(lead.website);
        await db.$transaction([db.websiteAudit.create({data:{leadId:lead.id,result:JSON.stringify(result)}}),db.auditLog.create({data:{entityId:lead.id,action:"Website audited",detail:result.url}})]);
        return NextResponse.json({message:"Website findings saved."});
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
        return NextResponse.json({message:"Contact and collection source saved."});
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
        return NextResponse.json({message:status+" · "+check.detail});
      }
      case "saveNiche": {
        await db.niche.upsert({where:{name:input.industry},update:{country:input.country},create:{name:input.industry,country:input.country}});
        return NextResponse.json({message:"Niche saved."});
      }
      case "campaign": {
        const campaign=await db.campaign.create({data:{name:input.industry+" · "+input.country,industry:input.industry,country:input.country,status:"Draft"}});
        return NextResponse.json({message:"Created draft campaign "+campaign.name+"."});
      }
      case "suggest": {
        const suggestion=await suggestNiche(input.industry,input.country);
        return NextResponse.json({message:suggestion.aiSuggestion ? "Gemini suggestion: "+suggestion.aiSuggestion : "Gemini is unavailable. The rule-based review questions are shown below."});
      }
    }
  } catch(error) {
    const message=error instanceof Error ? error.message : "";
    // Allow known service messages while excluding raw DNS, database and provider details.
    const safe=error instanceof InputError || /^(Configure a Brave|Brave Search returned HTTP|Website (points|exceeds|redirect|lookup)|Choose a public website|This site's robots|Unable to confirm the site's robots|The website (returned|did not)|Another website audit|Check CSV row|Import 1 to 500|Email already belongs)/.test(message);
    return NextResponse.json({error:safe?message:"The operation could not be completed. Check the input and connection, then retry."},{status:400});
  }
}

