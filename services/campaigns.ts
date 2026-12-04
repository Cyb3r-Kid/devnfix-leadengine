import type {Prisma} from "@prisma/client";
import {db} from "./db";
import {digest,draftInput} from "./message";
import {runOutreach, OutreachError, reviewed, eligibility} from "./outreach";
import {demoMode,liveSendingEnabled} from "./mode";
import {LeaseBusyError, withLease} from "./coordination";

export async function invalidateCampaign(tx:Prisma.TransactionClient,id:string){
  await tx.campaign.update({where:{id},data:{revision:{increment:1},approvedRevision:null,approvedBy:null,approvedAt:null,status:"Draft"}});
  await tx.sendJob.updateMany({where:{campaignId:id,status:{in:["Queued","Retry"]}},data:{status:"Cancelled",detail:"Campaign changed; approval invalidated."}});
  await tx.emailDraft.updateMany({where:{campaignId:id,status:"Approved"},data:{status:"Draft",revision:{increment:1}}});
}
export async function approveCampaign(id:string,reviewer:string){
 return db.$transaction(async tx=>{
  const user=await tx.user.findUnique({where:{id:reviewer}});
  if(user?.role!=="Owner")throw new OutreachError("Owner permission required.");
  const campaign=await tx.campaign.findUniqueOrThrow({where:{id},include:{drafts:{include:{versions:{orderBy:{revision:"desc"},take:1}}}}});
  const drafts=campaign.drafts.filter(d=>["Reviewed","Approved"].includes(d.status));
  if(!drafts.length || campaign.drafts.some(d=>d.status==="Draft"))throw new OutreachError("Preview every draft before approving the campaign.");
  const members=await tx.campaignLead.findMany({where:{campaignId:id}});
  if(members.some(m=>!campaign.drafts.some(d=>d.leadId===m.leadId && ["Reviewed","Approved","Sent","Simulated"].includes(d.status))))throw new OutreachError("Generate and preview a message for every campaign member.");
  if(new Set(drafts.map(d=>d.leadId)).size!==drafts.length)throw new OutreachError("Keep one message per lead in the campaign.");
  await tx.campaign.update({where:{id},data:{approvedRevision:campaign.revision,approvedBy:reviewer,approvedAt:new Date(),status:"Active"}});
  for(const d of drafts){
    const v=d.versions[0];
    if(!v || v.revision!==d.revision || digest(v.payload)!==v.digest)throw new OutreachError("Preview each current message first.");
    const checked=await reviewed(tx,{id:d.id,revision:d.revision,digest:v.digest});
    await eligibility(tx,checked.draft,checked.mail);
    await tx.approval.upsert({where:{versionId:v.id},create:{versionId:v.id,reviewer},update:{}});
    await tx.emailDraft.update({where:{id:d.id},data:{status:"Approved"}});
    await tx.sendJob.upsert({where:{draftId_revision:{draftId:d.id,revision:d.revision}},create:{campaignId:id,draftId:d.id,revision:d.revision,digest:v.digest,campaignRevision:campaign.revision},update:{}});
  }
  await tx.auditLog.create({data:{action:"Campaign approved and queued",entityId:id,detail:reviewer+" / revision "+campaign.revision}});
  return {queued:drafts.length};
 },{timeout:30000});
}
export async function generateCampaign(id:string,reviewer:string){
 const c=await db.campaign.findUniqueOrThrow({where:{id},include:{members:{include:{lead:{include:{contacts:true}}}},drafts:true}});
 if(c.approvedRevision!==null)throw new OutreachError("Edit the campaign to invalidate approval before regenerating.");
 const settings=await db.appSettings.findUniqueOrThrow({where:{id:"local"}});
 const template=c.templateId?await db.emailTemplate.findUnique({where:{id:c.templateId}}):null;
 let generated=0;
 for(const member of c.members){
  const existing=c.drafts.find(d=>d.leadId===member.leadId);
  if(existing)continue;
  const contact=member.lead.contacts.find(c=>["Business","Business role"].includes(c.type)&&c.sourceUrl&&!['Invalid','Risky','Suppressed'].includes(c.status));
  if(!contact)continue;
  const input=draftInput.parse({leadId:member.leadId,campaignId:id,to:contact.email,subject:template?.subject??"Website enquiry for {{business_name}}",body:template?.body??"Hello {{business_name}} team,\n\nI’m reaching out from "+settings.companyName+" to ask whether you are considering a new business website or improvements to your current site.\n\nWould a short conversation about your requirements be useful?",signature:settings.signature,portfolioIds:JSON.parse(c.portfolioIds)});
  const draft=await runOutreach({action:"save",input},reviewer);
  if(draft && "id" in draft && "revision" in draft)await runOutreach({action:"preview",id:String(draft.id),revision:Number(draft.revision)},reviewer);
  generated++;
 }
 return {generated,skipped:c.members.length-generated};
}
export async function processQueue(){
 const owner=await db.user.findFirst({where:{role:"Owner"}});
 if(!owner)throw new OutreachError("Owner account required.");
 if(!demoMode()&&!liveSendingEnabled())return {processed:0,results:[],reason:"Live email sending is disabled."};
 try{
  return await withLease("queue-process", async assertHeld => {
   const jobs=await db.sendJob.findMany({where:{status:{in:["Queued","Retry"]},nextAttemptAt:{lte:new Date()}},orderBy:{createdAt:"asc"},take:10});
   const results=[];
   for(const job of jobs){
    assertHeld();
    const settings=await db.appSettings.findUnique({where:{id:"local"}});
    if(settings?.emergencyStop)break;
    const campaign=await db.campaign.findUniqueOrThrow({where:{id:job.campaignId}});
    if(campaign.status!=="Active" || campaign.approvedRevision!==job.campaignRevision || campaign.revision!==job.campaignRevision)continue;
    const claimed=await db.sendJob.updateMany({where:{id:job.id,status:{in:["Queued","Retry"]}},data:{status:"Processing",attempts:{increment:1}}});
    if(!claimed.count)continue;
    try{
     const result=await runOutreach({action:"send",id:job.draftId,revision:job.revision,digest:job.digest},owner.id);
     await db.sendJob.update({where:{id:job.id},data:{status:result && "status" in result ? String(result.status):"Sent",detail:""}});
     results.push({id:job.id,status:"Processed"});
    }catch(error){
     if(error instanceof LeaseBusyError){
      await db.sendJob.update({where:{id:job.id},data:{status:job.status,attempts:job.attempts}});
      break;
     }
     const reservation=await db.sentEmail.findFirst({where:{version:{draftId:job.draftId}}});
     const detail=error instanceof OutreachError?error.message:"Gmail or database unavailable; check connection.";
     const status=reservation?"Review required":job.attempts>=2?"Blocked":"Retry";
     await db.sendJob.update({where:{id:job.id},data:{status,detail,nextAttemptAt:new Date(Date.now()+60000*2**job.attempts)}});
     results.push({id:job.id,status});
    }
   }
   return {processed:results.length,results};
  }, 120_000, "Queue processing is already running.");
 }catch(error){
  if(error instanceof LeaseBusyError)return {processed:0,results:[],reason:error.message};
  throw error;
 }
}
