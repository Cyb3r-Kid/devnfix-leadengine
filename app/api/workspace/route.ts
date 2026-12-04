import {NextResponse} from "next/server";
import {z} from "zod";
import {assertOrigin,requireOwner,requireUser} from "../../../services/auth";
import {workspaceData} from "../../../services/workspace";
import {invalidateCampaign} from "../../../services/campaigns";
import {categories} from "../../../services/intelligence";
import {db,databaseUrl} from "../../../services/db";
import {importCsv,saveLead,leadInput,url} from "../../../services/prospects";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const states=["New","Missing contact","Researching","Contacted","Replied","Interested","Qualified","Converted","Closed"] as const;
const campaignStates=["Draft","Researching","Ready","Paused","Completed","Archived"] as const;
const conversationStates=["New reply",...categories] as const;
async function mutate(a:Record<string,unknown>){
 const str=(k:string,max=5000)=>z.string().trim().max(max).parse(a[k]??"");
 const required=(k:string,max=200)=>z.string().trim().min(1).max(max).parse(a[k]);
 const email=()=>z.email().parse(required("email")).toLowerCase();
 const id=str("id",200);
 switch(a.action){
 case "prospect":{const input=leadInput.parse({...a,method:"Manual"});return (await db.$transaction(t=>saveLead(t,input))).id}
 case "csv":return "Imported "+await importCsv(required("csv",500000))+" rows.";
 case "leadEdit":{const p=leadInput.parse({...a,email:""});const {identity}=await import("../../../services/prospects");await db.businessLead.update({where:{id},data:{name:p.name,website:p.website,identity:identity(p),industry:p.industry,country:p.country,city:p.city,notes:str("notes"),status:z.enum(states).parse(a.status),websiteStatus:z.enum(["Unverified","Official website","No verified website"]).parse(a.websiteStatus??"Unverified"),score:z.coerce.number().int().min(0).max(100).parse(a.score??0)}});break}
 case "archive":{await db.businessLead.updateMany({where:{id:{in:z.array(z.string()).min(1).max(500).parse(a.ids)}},data:{archived:a.archived===true}});break}
 case "deleteLead":{const lead=await db.businessLead.findUniqueOrThrow({where:{id},include:{_count:{select:{drafts:true,sentEmails:true,conversations:true}}}});if(!lead.archived||lead.name!==str("confirm")||Object.values(lead._count).some(Boolean))throw Error("Archive first, confirm the exact name, and retain prospects with correspondence.");await db.businessLead.delete({where:{id}});break}
 case "contact":{const address=email(),contactId=str("contactId");const p={email:address,type:z.enum(["Business","Personal"]).parse(a.type),sourceUrl:required("sourceUrl",2048),method:"Manual",status:"Unverified",verifiedAt:null,provider:""};await db.$transaction(async t=>{if(contactId){const old=await t.contact.findFirstOrThrow({where:{id:contactId,leadId:id}});await t.auditLog.create({data:{action:"Contact corrected",entityId:id,detail:old.email+" → "+address}});await t.contact.update({where:{id:contactId},data:p})}else await t.contact.create({data:{...p,leadId:id}});await t.businessLead.updateMany({where:{id,status:"Missing contact"},data:{status:"New"}})});break}
 case "consent":{const address=email();await db.contact.findFirstOrThrow({where:{leadId:id,email:address}});const lead=await db.businessLead.findUniqueOrThrow({where:{id}});await db.consentRecord.create({data:{leadId:id,email:address,country:lead.country,basis:required("basis"),evidence:required("evidence",3000)}});break}
 case "followup":await db.followUp.create({data:{leadId:id,dueAt:z.coerce.date().parse(a.dueAt),note:required("note",500)}});break;
 case "portfolio":{const thumbnail=str("thumbnail",2048);if(thumbnail)url.parse(thumbnail);const values={name:required("name"),url:url.parse(a.url),industry:str("industry"),description:str("description"),technologies:str("technologies"),tags:str("tags"),services:str("services"),thumbnail,active:a.active!==false};if(id)await db.portfolioProject.update({where:{id},data:values});else await db.portfolioProject.create({data:values});break}
 case "deletePortfolio":{await db.portfolioProject.delete({where:{id,name:required("confirm")}});break}
 case "campaign":{const portfolioIds=z.array(z.string()).default([]).parse(a.portfolioIds);const values={name:required("name"),industry:str("industry"),city:str("city"),country:str("country"),notes:str("notes"),status:z.enum(campaignStates).parse(a.status||"Draft"),target:z.coerce.number().int().min(1).max(10000).parse(a.target||50),templateId:str("templateId")||null,portfolioIds:JSON.stringify(portfolioIds)};if(id)await db.$transaction(async tx=>{await invalidateCampaign(tx,id);await tx.campaign.update({where:{id},data:values})});else await db.campaign.create({data:values});break}
 case "membership":{const leadIds=z.array(z.string()).min(1).max(500).parse(a.ids);await db.$transaction(async tx=>{await invalidateCampaign(tx,id);if(a.remove===true)await tx.campaignLead.deleteMany({where:{campaignId:id,leadId:{in:leadIds}}});else for(const leadId of leadIds)await tx.campaignLead.upsert({where:{campaignId_leadId:{campaignId:id,leadId}},create:{campaignId:id,leadId},update:{}})});break}
 case "conversation":{const status=z.enum(conversationStates).parse(a.status);await db.$transaction(async t=>{const c=await t.conversation.update({where:{id},data:{status},include:{messages:true}});if(status==="Unsubscribe"){const addrs=c.messages.map(m=>m.sender.match(/<([^>]+)>/)?.[1]||m.sender).map(e=>e.trim().toLowerCase()).filter(e=>z.email().safeParse(e).success);if(!addrs.length)throw Error("A sender address is required for suppression.");for(const email of new Set(addrs))await t.suppressionRecord.upsert({where:{email},create:{email,reason:"Unsubscribe"},update:{reason:"Unsubscribe"}})}if(status==="Interested"&&c.leadId)await t.businessLead.update({where:{id:c.leadId},data:{status:"Interested"}})});break}
 case "suppress":{const address=email(),reason=required("reason");await db.suppressionRecord.upsert({where:{email:address},create:{email:address,reason},update:{reason}});break}
 case "settings":{await db.appSettings.update({where:{id:"local"},data:{companyName:required("companyName"),postalAddress:str("postalAddress"),website:str("website"),signature:str("signature"),countries:str("countries"),dailyLimit:z.coerce.number().int().min(1).max(50).parse(a.dailyLimit),notifications:a.notifications===true,defaultPortfolio:JSON.stringify(z.array(z.string()).default([]).parse(a.defaultPortfolio))}});break}
 case "read":await db.notification.updateMany({where:{read:false},data:{read:true}});break;
 case "backup":{
  if(process.env.VERCEL==="1" || !databaseUrl().startsWith("file:")){
   throw Error("Local SQLite backups are disabled in hosted or PostgreSQL deployments. Use managed PostgreSQL backups and workspace exports.");
  }
  const {backup}=await import("../../../scripts/backup.mjs");
  return "Backup saved to "+backup();
 }
 default:throw Error("Unknown action.")
 }
 return "Saved."
}
export async function GET(){if(!await requireUser().catch(()=>null))return NextResponse.json({error:"Sign in required."},{status:401});return NextResponse.json(await workspaceData(),{headers:{"Cache-Control":"no-store"}})}
export async function POST(req:Request){try{assertOrigin(req);await requireOwner()}catch{return NextResponse.json({error:"Owner permission and same origin required."},{status:403})}
 try{if(Number(req.headers.get("content-length"))>650000)throw Error("Request too large.");const raw=await req.text();if(raw.length>650000)throw Error("Request too large.");const a=z.record(z.string(),z.unknown()).parse(JSON.parse(raw));const result=await mutate(a);await db.auditLog.create({data:{action:String(a.action).slice(0,80),entityId:String(a.id??(a.action==="prospect"?result:"")).slice(0,200)}});return NextResponse.json({result})}catch(e){const msg=e instanceof z.ZodError?e.issues.map(i=>i.path.join(".")+" "+i.message).join(", "):e instanceof Error && !/prisma|invocation|constraint|database|query|transaction/i.test(e.message)?e.message:"The record could not be saved. Check for duplicate or linked records.";return NextResponse.json({error:msg.slice(0,300)},{status:400})}}

