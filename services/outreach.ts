import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "./db";
import { digest, draftInput, eligibleCountry, renderMessage, type Message } from "./message";
import { sendGmail, syncGmail } from "./gmail";
import { demoMode, demoSender,liveSendingEnabled } from "./mode";
import {withLease} from "./coordination";

type Tx = Prisma.TransactionClient;
export const MUTABLE = ["Draft","Reviewed","Approved"];
export class OutreachError extends Error {}
function check(condition: unknown, message:string): asserts condition {
  if (!condition) throw new OutreachError(message);
}
const id = z.string().min(1).max(100);
const revision = z.number().int().positive();
const versionRequest = { id, revision, digest: z.string().regex(/^[a-f0-9]{64}$/) };
export const operations = z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),id:id.optional(),revision:revision.optional(),input:draftInput}),
  z.object({action:z.literal("preview"),id,revision}),
  z.object({action:z.literal("approve"),...versionRequest,acknowledged:z.literal(true)}),
  z.object({action:z.literal("reject"),id,revision}),
  z.object({action:z.literal("send"),...versionRequest}),
  z.object({action:z.literal("test"),...versionRequest}),
  z.object({action:z.literal("template"),name:z.string().trim().min(1).max(120),industry:z.string().max(120),subject:z.string().trim().min(1).max(250),body:z.string().trim().min(1).max(60000)})
]);
type Operation = z.infer<typeof operations>;
const audit = (tx: Tx, action:string, entityId:string, detail="") => tx.auditLog.create({data:{action,entityId,detail}});
export async function studioData() {
  const [leads,campaigns,projects,templates,drafts,settings,mailbox] = await Promise.all([
    db.businessLead.findMany({where:{archived:false},select:{id:true,name:true,industry:true,contacts:{select:{email:true}}},orderBy:{name:"asc"}}),
    db.campaign.findMany({where:{status:{not:"Archived"}},select:{id:true,name:true,templateId:true,portfolioIds:true,members:{select:{leadId:true}}},orderBy:{name:"asc"}}),
    db.portfolioProject.findMany({where:{active:true},select:{id:true,name:true,url:true,industry:true},orderBy:{name:"asc"}}),
    db.emailTemplate.findMany({orderBy:{updatedAt:"desc"}}),
    db.emailDraft.findMany({orderBy:{updatedAt:"desc"},take:200,include:{lead:{select:{name:true}},versions:{orderBy:{revision:"desc"},take:1,select:{revision:true,payload:true,digest:true,sent:{select:{status:true,detail:true,gmailMessageId:true}}}}}}),
    db.appSettings.findUnique({where:{id:"local"},select:{signature:true,defaultPortfolio:true}}),
    db.gmailAccount.findUnique({where:{id:"local"},select:{email:true,token:true}})
  ]);
  return {leads,campaigns,projects,templates,drafts,signature:settings?.signature||"",defaultPortfolio:settings?.defaultPortfolio||"",from:demoMode()?demoSender:mailbox?.token?mailbox.email:"",demo:demoMode()};
}
async function current(tx:Tx, data:{id:string;revision:number}) {
  const draft = await tx.emailDraft.findUnique({where:{id:data.id},include:{lead:true}});
  check(draft && draft.revision===data.revision,"This draft changed. Reload the saved draft before continuing.");
  return draft;
}
async function compose(tx:Tx, draft:Awaited<ReturnType<typeof current>>) {
  const input = draftInput.parse(JSON.parse(draft.input));
  const [projects,settings,mailbox] = await Promise.all([
    tx.portfolioProject.findMany({where:{active:true,id:{in:input.portfolioIds}}}),
    tx.appSettings.findUnique({where:{id:"local"}}),
    tx.gmailAccount.findUnique({where:{id:"local"}})
  ]);
  check(settings, "Complete your business information in Settings.");
  try {return renderMessage(input,draft.lead,projects,settings,demoMode()?demoSender:mailbox?.token ? mailbox.email : "");}
  catch(error){throw new OutreachError(error instanceof z.ZodError ? "Review the sender address and personalized subject." : (error as Error).message);}
}
export async function eligibility(tx:Tx, draft:Awaited<ReturnType<typeof current>>, mail:Message) {
  const settings = await tx.appSettings.findUnique({where:{id:"local"}});
  check(settings && eligibleCountry(draft.lead.country,settings.countries),"Review the prospect country and permitted countries in Settings.");
  check(!draft.lead.archived,"Archived prospects cannot receive outreach.");
  if(draft.campaignId) {
    const member=await tx.campaignLead.findUnique({where:{campaignId_leadId:{campaignId:draft.campaignId,leadId:draft.leadId}},include:{campaign:true}});
    check(member && !["Paused","Archived","Completed","Cancelled"].includes(member.campaign.status),"Campaign membership or status prevents sending.");
    check(member.campaign.approvedRevision===member.campaign.revision,"Campaign approval is required for its current version.");
  }
  const recipients=[mail.to,...mail.cc,...mail.bcc];
  const suppressed = await tx.suppressionRecord.findFirst({where:{email:{in:recipients}}});
  check(!suppressed,"A recipient is on the global suppression list.");
  const previous=await tx.sentEmail.findFirst({where:{OR:[{leadId:draft.leadId},{recipients:{some:{email:{in:recipients}}}}]}});
  check(!previous,"Outreach already exists for this prospect or a recipient. Check sending history.");
  for (const email of recipients) {
    if(email===mail.from && email!==mail.to) continue;
    const contact = await tx.contact.findUnique({where:{email},include:{lead:true}});
    check(contact && ["Business","Business role"].includes(contact.type) && contact.sourceUrl.trim() && !contact.lead.archived, "Every external recipient needs a sourced professional contact.");
    check(contact.leadId===draft.leadId,"Each external recipient must belong to the selected business.");
    check(!["Invalid","Risky","Suppressed"].includes(contact.status),"A recipient's contact verification blocks sending.");
    const consent = await tx.consentRecord.findFirst({where:{leadId:contact.leadId,email,country:contact.lead.country},orderBy:{createdAt:"desc"}});
    check(consent && consent.basis.trim() && consent.evidence.trim(),"Record eligibility evidence for every external recipient in the prospect record.");
  }
}
export async function reviewed(tx:Tx, data:{id:string;revision:number;digest:string}) {
  const draft=await current(tx,data);
  const version=await tx.emailVersion.findUnique({where:{draftId_revision:{draftId:draft.id,revision:draft.revision}},include:{approval:true}});
  check(version && version.digest===data.digest && digest(version.payload)===data.digest,"Preview this version before continuing.");
  const mail=await compose(tx,draft);
  check(digest(JSON.stringify(mail))===data.digest,"The sender, prospect, settings or portfolio changed. Save and preview a fresh version.");
  return {draft,version,mail};
}
export async function runOutreach(data:Operation, reviewer:string, transport=sendGmail, synchronize=syncGmail) {
  if(["send","test"].includes(data.action))return withLease("outreach-send",()=>runOutreachUnlocked(data,reviewer,transport,synchronize));
  return runOutreachUnlocked(data,reviewer,transport,synchronize);
}
async function runOutreachUnlocked(data:Operation, reviewer:string, transport=sendGmail, synchronize=syncGmail) {
  if(["approve","send","test"].includes(data.action)){
    const owner=await db.user.findUnique({where:{id:reviewer}});
    check(owner?.role==="Owner","Owner permission required.");
  }
  if(["send","test"].includes(data.action)&&!demoMode())check(liveSendingEnabled(),"Live email sending is disabled. The owner must explicitly enable EMAIL_SENDING_ENABLED.");
  if(data.action==="template") {
    const {name,industry,subject,body}=data;
    return db.emailTemplate.create({data:{name,industry,subject,body}});
  }
  if(data.action==="save") return db.$transaction(async tx=>{
    const input=data.input;
    const lead=await tx.businessLead.findUnique({where:{id:input.leadId}});
    check(lead && !lead.archived,"Select an active prospect.");
    if(input.campaignId) check(await tx.campaignLead.findUnique({where:{campaignId_leadId:{campaignId:input.campaignId,leadId:lead.id}}}),"Add this prospect to the campaign first.");
    const fields={input:JSON.stringify(input),leadId:lead.id,campaignId:input.campaignId||null,status:"Draft"};
    const {invalidateCampaign}=await import("./campaigns");
    const previous=data.id?await tx.emailDraft.findUnique({where:{id:data.id}}):null;
    const affected=[...new Set([previous?.campaignId,input.campaignId].filter((v):v is string=>!!v))];
    // Editing any member message revokes the entire campaign approval.
    for(const campaignId of affected){const c=await tx.campaign.findUniqueOrThrow({where:{id:campaignId}});if(c.approvedRevision!==null)await invalidateCampaign(tx,campaignId);}
    if(data.id) {
      const updated=await tx.emailDraft.updateMany({where:{id:data.id,revision:(data.revision??0)+(previous?.status==="Approved"&&previous.campaignId&&affected.includes(previous.campaignId)?1:0),status:{in:MUTABLE}},data:{...fields,revision:{increment:1}}});
      check(updated.count,"This draft changed or is locked. Reload before editing.");
      await audit(tx,"Draft edited",data.id);
      return tx.emailDraft.findUniqueOrThrow({where:{id:data.id}});
    }
    const draft=await tx.emailDraft.create({data:fields});
    await audit(tx,"Draft created",draft.id);
    return draft;
  });
  if(data.action==="preview" || data.action==="approve" || data.action==="reject") return db.$transaction(async tx=>{
    if(data.action==="approve") {
      const {draft,version,mail}=await reviewed(tx,data);
      check(draft.status==="Reviewed","Preview the current version before approving.");
      await eligibility(tx,draft,mail);
      await tx.approval.create({data:{versionId:version.id,reviewer}});
      await audit(tx,"Message approved",draft.id,version.digest);
      return tx.emailDraft.update({where:{id:draft.id},data:{status:"Approved"}});
    }
    const draft=await current(tx,data);
    check(MUTABLE.includes(draft.status),"This message is locked.");
    if(data.action==="reject") {
      await audit(tx,"Draft rejected",draft.id);
      return tx.emailDraft.update({where:{id:draft.id},data:{status:"Rejected"}});
    }
    check(draft.status!=="Approved","Edit the draft to request a new preview.");
    const payload=JSON.stringify(await compose(tx,draft));
    const existing=await tx.emailVersion.findUnique({where:{draftId_revision:{draftId:draft.id,revision:draft.revision}}});
    check(!existing || existing.digest===digest(payload),"Message inputs changed. Save the draft to create a fresh version.");
    const version=existing || await tx.emailVersion.create({data:{draftId:draft.id,revision:draft.revision,payload,digest:digest(payload)}});
    await tx.emailDraft.update({where:{id:draft.id},data:{status:"Reviewed"}});
    return version;
  });
  if(data.action==="test") {
    const settings=await db.appSettings.findUniqueOrThrow({where:{id:"local"}});
    check(!settings.emergencyStop,"Emergency stop is enabled.");
    const {mail}=await db.$transaction(tx=>reviewed(tx,data));
    const sent=await transport({...mail,to:mail.from,replyTo:mail.from,cc:[],bcc:[],subject:"[Test] "+mail.subject,messageId:"<"+randomUUID()+"@devnfix.local>"});
    await audit(db,demoMode()?"Demo test simulated":"Test sent to connected mailbox",data.id,sent.id);
    return {test:true};
  }
  check(data.action==="send","Unsupported outreach action.");
  await synchronize();
  const {record,mail} = await db.$transaction(async tx=>{
    const {draft,version,mail}=await reviewed(tx,data);
    check(draft.status==="Approved" && version.approval,"An explicit approval for this version is required.");
    await eligibility(tx,draft,mail);
    const settings=await tx.appSettings.findUniqueOrThrow({where:{id:"local"}});
    check(!settings.emergencyStop,"Emergency stop is enabled.");
    const count=await tx.sentEmail.count({where:{sentAt:{gte:new Date(Date.now()-86400000)}}});
    check(count<settings.dailyLimit,"The rolling 24-hour sending limit has been reached.");
    const record=await tx.sentEmail.create({data:{versionId:version.id,leadId:draft.leadId,campaignId:draft.campaignId,recipient:mail.to,fromEmail:mail.from,subject:mail.subject,body:mail.text,rfcMessageId:"<"+randomUUID()+"@devnfix.local>",recipients:{create:[...new Set([mail.to,...mail.cc,...mail.bcc])].filter(email=>email!==mail.from || email===mail.to).map(email=>({email}))}}});
    await tx.emailDraft.update({where:{id:draft.id},data:{status:"Sending"}});
    await audit(tx,"Send reserved",draft.id,record.rfcMessageId);
    return {record,mail};
  });
  try {
    const receipt=await transport({...mail,messageId:record.rfcMessageId});
    await db.$transaction(async tx=>{
      await tx.sentEmail.update({where:{id:record.id},data:{status:demoMode()?"Simulated":"Sent",gmailMessageId:receipt.id,gmailThreadId:receipt.threadId}});
      await tx.emailDraft.update({where:{id:data.id},data:{status:demoMode()?"Simulated":"Sent"}});
      await tx.businessLead.updateMany({where:{id:record.leadId,status:{in:["New","Researching","Missing contact"]}},data:{status:"Contacted"}});
      await audit(tx,demoMode()?"Demo message simulated":"Gmail accepted message",data.id,receipt.id);
    });
    return {status:demoMode()?"Simulated":"Sent",gmailMessageId:receipt.id};
  } catch {
    const detail="Delivery could not be confirmed. Check Gmail Sent using "+record.rfcMessageId+" before any manual follow-up.";
    await db.$transaction([db.sentEmail.update({where:{id:record.id},data:{status:"Uncertain",detail}}),db.emailDraft.update({where:{id:data.id},data:{status:"Uncertain"}}),audit(db,"Delivery unconfirmed",data.id,detail)]);
    throw new OutreachError(detail);
  }
}

