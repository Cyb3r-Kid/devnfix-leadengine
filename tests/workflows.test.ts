import {beforeEach,describe,expect,it,vi,afterEach} from "vitest";
import {db} from "../services/db";
import {leadInput,saveLead,importCsv,csvCell} from "../services/prospects";
import {runOutreach} from "../services/outreach";
import {draftInput} from "../services/message";
import {approveCampaign,invalidateCampaign,processQueue,generateCampaign} from "../services/campaigns";
import {sendGmail,saveIncoming,syncGmail,beginGoogle,finishGoogle,disconnectGoogle} from "../services/gmail";
import {seal,open} from "../services/crypto";
import {analyzeRules,categories,OpenAIReplyProvider} from "../services/intelligence";
import {hashPassword,matches,assertOwner,assertOrigin} from "../services/auth";
import {encodeMessage,validState} from "../services/gmail-protocol";
import {unsubscribeToken,unsubscribeEmail} from "../services/unsubscribe";

vi.mock("next/headers",()=>({cookies:async()=>({get:()=>undefined})}));
const transport=vi.fn(async()=>({id:"gmail-1",threadId:"thread-1"}));
const synchronize=vi.fn(async()=>({added:0}));
beforeEach(async()=>{
 for(const model of ["BackgroundTask","RateLimitBucket","ExecutionLease","SendJob","OutreachRecipient","SentEmail","Approval","EmailVersion","EmailDraft","EmailMessage","Conversation","CampaignLead","Campaign","ConsentRecord","EnrichmentRecord","WebsiteAudit","Contact","LeadSource","FollowUp","Meeting","Deal","BusinessLead","SuppressionRecord","Session","User","Workspace","GmailAccount","AppSettings","AuditLog","Notification","EmailTemplate","PortfolioProject"]){await db.$executeRawUnsafe('DELETE FROM "'+model+'"')}
 await db.workspace.create({data:{id:"local",name:"Test"}});
 await db.user.create({data:{id:"owner",workspaceId:"local",email:"owner@example.org",name:"Owner",password:"unused"}});
 await db.appSettings.create({data:{companyName:"Devnfix",postalAddress:"Test address",countries:"Canada",dailyLimit:50}});
 transport.mockClear();synchronize.mockClear();
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
async function fixture(campaign=false){
 const input=leadInput.parse({name:"Example Studio",country:"Canada",city:"Toronto",email:"info@example.org",sourceUrl:"https://example.org/contact"});
 const lead=await db.$transaction(tx=>saveLead(tx,input));
 await db.consentRecord.create({data:{leadId:lead.id,email:input.email,country:"Canada",basis:"Owner-reviewed evidence",evidence:"Test fixture only"}});
 const c=campaign?await db.campaign.create({data:{name:"Test campaign",members:{create:{leadId:lead.id}}}}):null;
 const mail=draftInput.parse({leadId:lead.id,campaignId:c?.id??"",to:input.email,subject:"Hello {{business_name}}",body:"Would a new website be useful?"});
 const draft=await runOutreach({action:"save",input:mail},"owner");
 if(!draft||!("revision" in draft)||!("id" in draft))throw Error("Missing draft");
 const version=await runOutreach({action:"preview",id:String(draft.id),revision:Number(draft.revision)},"owner");
 if(!version||!("digest" in version))throw Error("Missing version");
 return {lead,c,mail,draft:{id:String(draft.id),revision:Number(draft.revision)},version:{digest:String(version.digest)}};
}
async function approve(f:Awaited<ReturnType<typeof fixture>>){return runOutreach({action:"approve",...f.draft,...f.version,acknowledged:true},"owner")}
async function send(f:Awaited<ReturnType<typeof fixture>>){return runOutreach({action:"send",...f.draft,...f.version},"owner",transport,synchronize)}
describe("authentication and authorization",()=>{
 it("hashes passwords and rejects incorrect passwords",async()=>{const hash=await hashPassword("a-long-test-password");expect(await matches("a-long-test-password",hash)).toBe(true);expect(await matches("wrong-password",hash)).toBe(false)});
 it("rejects viewers and cross-origin mutation",()=>{expect(()=>assertOwner({role:"Viewer"})).toThrow(/Owner/);expect(()=>assertOrigin(new Request("http://localhost:3000",{headers:{origin:"https://evil.example",host:"localhost:3000"}}))).toThrow(/origin/)});
 it("does not approve for unauthorized users",async()=>{const f=await fixture();await expect(runOutreach({action:"approve",...f.draft,...f.version,acknowledged:true},"missing")).rejects.toThrow(/Owner/)});
});
describe("CRM and database",()=>{
 it("creates, reads, updates and deletes leads with duplicate detection",async()=>{const p=leadInput.parse({name:"Business",city:"Toronto",country:"Canada"});const a=await db.$transaction(t=>saveLead(t,p));const b=await db.$transaction(t=>saveLead(t,p));expect(a.id).toBe(b.id);await db.businessLead.update({where:{id:a.id},data:{notes:"Reviewed"}});expect((await db.businessLead.findUniqueOrThrow({where:{id:a.id}})).notes).toBe("Reviewed");await db.businessLead.delete({where:{id:a.id}});expect(await db.businessLead.count()).toBe(0)});
 it("imports CSV atomically and preserves source provenance",async()=>{expect(await importCsv('name,country,email,sourceUrl\nStudio,Canada,info@example.org,https://example.org/contact\nStudio,Canada,info@example.org,https://example.org/contact')).toBe(2);expect(await db.businessLead.count()).toBe(1);expect((await db.contact.findFirstOrThrow()).status).toBe("Unverified");expect((await db.contact.findFirstOrThrow()).sourceUrl).toContain("contact");await expect(importCsv('name,email\nBroken,invalid')).rejects.toThrow(/row/);expect(await db.businessLead.count()).toBe(1)});
 it("rolls back conflicting CSV emails",async()=>{await expect(importCsv('name,email\nOne,info@example.org\nTwo,info@example.org')).rejects.toThrow();expect(await db.businessLead.count()).toBe(0)});
 it("neutralizes spreadsheet formulas",()=>{expect(csvCell(' =HYPERLINK("bad")')).toMatch(/^"'/)});
 it("enforces foreign keys",async()=>{await expect(db.meeting.create({data:{leadId:"missing",title:"Bad",startsAt:new Date()}})).rejects.toThrow()});
 it("stores meetings, deals and follow-up completion",async()=>{const f=await fixture();const follow=await db.followUp.create({data:{leadId:f.lead.id,note:"Review reply",dueAt:new Date()}});await db.followUp.update({where:{id:follow.id},data:{completed:true}});expect((await db.followUp.findUniqueOrThrow({where:{id:follow.id}})).completed).toBe(true);await db.meeting.create({data:{leadId:f.lead.id,title:"Discovery",startsAt:new Date()}});await db.deal.create({data:{leadId:f.lead.id,title:"Website",value:500,stage:"Won"}});expect(await db.meeting.count()).toBe(1);expect((await db.deal.aggregate({_sum:{value:true},where:{stage:"Won"}}))._sum.value).toBe(500)});
});
describe("approved outreach safety",()=>{
 it("blocks production send/test before synchronization or reservation without owner opt-in",async()=>{
  const f=await fixture();await approve(f);vi.stubEnv("APP_MODE","production");vi.stubEnv("EMAIL_SENDING_ENABLED","false");
  await expect(send(f)).rejects.toThrow(/disabled/);
  await expect(runOutreach({action:"test",...f.draft,...f.version},"owner",transport,synchronize)).rejects.toThrow(/disabled/);
  expect(synchronize).not.toHaveBeenCalled();expect(transport).not.toHaveBeenCalled();expect(await db.sentEmail.count()).toBe(0);
 });
 it("blocks unapproved email",async()=>{const f=await fixture();await expect(send(f)).rejects.toThrow(/approval/);expect(transport).not.toHaveBeenCalled()});
 it("sends an approved message exactly once",async()=>{const f=await fixture();await approve(f);expect(await send(f)).toMatchObject({status:"Simulated"});await expect(send(f)).rejects.toThrow();expect(transport).toHaveBeenCalledTimes(1);expect(await db.sentEmail.count()).toBe(1)});
 it("invalidates approval after content changes",async()=>{const f=await fixture();await approve(f);await runOutreach({action:"save",...f.draft,input:{...f.mail,body:"Changed content"}},"owner");await expect(send(f)).rejects.toThrow(/changed/);expect(transport).not.toHaveBeenCalled()});
 it("blocks a changed sender or business footer",async()=>{const f=await fixture();await approve(f);await db.appSettings.update({where:{id:"local"},data:{postalAddress:"Changed address"}});await expect(send(f)).rejects.toThrow(/changed/)});
 it("checks suppression immediately before delivery",async()=>{const f=await fixture();await approve(f);await db.suppressionRecord.create({data:{email:f.mail.to,reason:"Unsubscribe"}});await expect(send(f)).rejects.toThrow(/suppression/);expect(transport).not.toHaveBeenCalled()});
 it("stops all sends with emergency stop",async()=>{const f=await fixture();await approve(f);await db.appSettings.update({where:{id:"local"},data:{emergencyStop:true}});await expect(send(f)).rejects.toThrow(/Emergency/)});
 it("enforces rolling send limit",async()=>{const f=await fixture();await approve(f);await db.appSettings.update({where:{id:"local"},data:{dailyLimit:0}});await expect(send(f)).rejects.toThrow(/limit/)});
 it("locks uncertain delivery instead of retrying",async()=>{const f=await fixture();await approve(f);const broken=vi.fn(async()=>{throw Error("timeout")});await expect(runOutreach({action:"send",...f.draft,...f.version},"owner",broken,synchronize)).rejects.toThrow(/could not be confirmed/);expect((await db.sentEmail.findFirstOrThrow()).status).toBe("Uncertain");await expect(send(f)).rejects.toThrow();expect(transport).not.toHaveBeenCalled()});
});
describe("campaign queue",()=>{
 it("leaves approved jobs untouched when production sending is disabled",async()=>{
  const f=await fixture(true);await approveCampaign(f.c!.id,"owner");vi.stubEnv("APP_MODE","production");vi.stubEnv("EMAIL_SENDING_ENABLED","false");
  expect(await processQueue()).toMatchObject({processed:0});expect((await db.sendJob.findFirstOrThrow()).status).toBe("Queued");expect((await db.sendJob.findFirstOrThrow()).attempts).toBe(0);
 });
 it("approves once, queues frozen versions and prevents duplicate jobs/sends",async()=>{const f=await fixture(true);await approveCampaign(f.c!.id,"owner");await approveCampaign(f.c!.id,"owner");expect(await db.sendJob.count()).toBe(1);await processQueue();await processQueue();expect(await db.sentEmail.count()).toBe(1);expect((await db.sendJob.findFirstOrThrow()).status).toBe("Simulated")});
 it("pauses and resumes sending",async()=>{const f=await fixture(true);await approveCampaign(f.c!.id,"owner");await db.campaign.update({where:{id:f.c!.id},data:{status:"Paused"}});expect((await processQueue()).processed).toBe(0);await db.campaign.update({where:{id:f.c!.id},data:{status:"Active"}});expect((await processQueue()).processed).toBe(1)});
 it("cancels stale jobs when campaign changes",async()=>{const f=await fixture(true);await approveCampaign(f.c!.id,"owner");await db.$transaction(tx=>invalidateCampaign(tx,f.c!.id));expect((await db.campaign.findUniqueOrThrow({where:{id:f.c!.id}})).approvedRevision).toBeNull();expect((await db.sendJob.findFirstOrThrow()).status).toBe("Cancelled");expect((await processQueue()).processed).toBe(0)});
 it("revokes batch approval when a member draft changes",async()=>{const f=await fixture(true);await approveCampaign(f.c!.id,"owner");await runOutreach({action:"save",...f.draft,input:{...f.mail,body:"Updated"}},"owner");expect((await db.campaign.findUniqueOrThrow({where:{id:f.c!.id}})).approvedRevision).toBeNull();expect((await processQueue()).processed).toBe(0)});
 it("blocks an unauthorized batch approval",async()=>{const f=await fixture(true);await expect(approveCampaign(f.c!.id,"viewer")).rejects.toThrow(/Owner/)});
 it("can generate personalized previews from campaign members",async()=>{const p=leadInput.parse({name:"Workshop",email:"hello@example.org",sourceUrl:"https://example.org",country:"Canada"});const lead=await db.$transaction(tx=>saveLead(tx,p));const c=await db.campaign.create({data:{name:"Auto draft",members:{create:{leadId:lead.id}}}});expect(await generateCampaign(c.id,"owner")).toMatchObject({generated:1});expect((await db.emailVersion.findFirstOrThrow()).payload).toContain("Workshop")});
});
describe("Gmail boundary and replies",()=>{
 it("imports paginated Gmail replies and advances the history cursor",async()=>{
  const f=await fixture();
  vi.stubEnv("APP_MODE","production");vi.stubEnv("VAULT_KEY",Buffer.alloc(32,2).toString("base64"));
  await db.gmailAccount.create({data:{email:"owner@example.org",token:seal(JSON.stringify({access:"fixture-token",refresh:"fixture-refresh",expires:Date.now()+3600000}))}});
  const fetcher=vi.fn(async(input:string|URL|Request)=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith("/profile"))return Response.json({historyId:"100"});
   if(url.pathname.endsWith("/messages"))return Response.json(url.searchParams.has("pageToken")?{messages:[{id:"page-2"}]}:{messages:[{id:"page-1"}],nextPageToken:"next"});
   const id=url.pathname.split("/").pop()!;
   return Response.json({id,threadId:"incoming-thread",internalDate:String(Date.now()),payload:{mimeType:"text/plain",headers:[{name:"From",value:f.mail.to}],body:{data:Buffer.from("We are interested").toString("base64url")}}});
  });
  vi.stubGlobal("fetch",fetcher);
  expect(await syncGmail()).toMatchObject({added:2});
  expect(await db.emailMessage.count()).toBe(2);
  expect((await db.gmailAccount.findFirstOrThrow()).historyId).toBe("100");
  expect((await db.conversation.findFirstOrThrow()).leadId).toBe(f.lead.id);
 });
 it("reports Gmail quota errors without advancing sync",async()=>{
  vi.stubEnv("APP_MODE","production");vi.stubEnv("VAULT_KEY",Buffer.alloc(32,3).toString("base64"));
  await db.gmailAccount.create({data:{email:"owner@example.org",token:seal(JSON.stringify({access:"fixture-token",refresh:"fixture-refresh",expires:Date.now()+3600000}))}});
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(null,{status:429})));
  await expect(syncGmail()).rejects.toThrow(/quota/);
  expect((await db.gmailAccount.findFirstOrThrow()).syncedAt).toBeNull();
 });
 it("verifies recipient opt-out signatures and rejects altered recipients",()=>{const token=unsubscribeToken("info@example.org");expect(unsubscribeEmail(token)).toBe("info@example.org");expect(()=>unsubscribeEmail(Buffer.from("other@example.org").toString("base64url")+"."+token.split(".")[1])).toThrow()});
 it("demo transport, sync and OAuth make no external requests",async()=>{const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);expect(await sendGmail({from:"owner@demo.example",to:"info@example.org",subject:"Test",text:"Test"})).toHaveProperty("id");await syncGmail();expect(()=>beginGoogle("owner")).toThrow(/demo/);await expect(finishGoogle("owner","state","code","cookie")).rejects.toThrow(/demo/);await expect(disconnectGoogle()).rejects.toThrow(/demo/);expect(fetcher).not.toHaveBeenCalled()});
 it("handles invalid Gmail credentials without claiming delivery",async()=>{vi.stubEnv("APP_MODE","production");vi.stubEnv("EMAIL_SENDING_ENABLED","true");vi.stubEnv("GOOGLE_CLIENT_ID","test");vi.stubEnv("GOOGLE_CLIENT_SECRET","test");vi.stubEnv("APP_ORIGIN","https://app.example.org");vi.stubEnv("VAULT_KEY",Buffer.alloc(32,1).toString("base64"));await db.gmailAccount.create({data:{email:"owner@example.org",token:seal(JSON.stringify({access:"invalid",refresh:"invalid",expires:0}))}});vi.stubGlobal("fetch",vi.fn(async()=>new Response(null,{status:401})));await expect(sendGmail({from:"owner@example.org",to:"info@example.org",subject:"Test",text:"Test"})).rejects.toThrow(/authorization failed/)});
 it("encrypts tokens and rejects tampering",()=>{const value=seal("secret");expect(value).not.toContain("secret");expect(open(value)).toBe("secret");expect(()=>open(value.slice(0,-4)+"AAAA")).toThrow()});
 it("links replies by sent thread and deduplicates sync",async()=>{const f=await fixture();await approve(f);await send(f);const message={id:"incoming-1",threadId:"thread-1",internalDate:String(Date.now()),labelIds:["INBOX"],payload:{mimeType:"text/plain",headers:[{name:"From",value:"info@example.org"},{name:"To",value:"owner@demo.example"},{name:"Subject",value:"Re: Website"}],body:{data:Buffer.from("We are interested").toString("base64url")}}};expect(await saveIncoming(message,"owner@demo.example")).toBe(1);expect(await saveIncoming(message,"owner@demo.example")).toBe(0);expect((await db.conversation.findFirstOrThrow()).leadId).toBe(f.lead.id)});
 it("suppresses incoming opt-outs before another send",async()=>{const f=await fixture();await saveIncoming({id:"opt-out",threadId:"opt-out-thread",internalDate:String(Date.now()),payload:{mimeType:"text/plain",headers:[{name:"From",value:f.mail.to}],body:{data:Buffer.from("Unsubscribe").toString("base64url")}}},"owner@demo.example");expect(await db.suppressionRecord.count()).toBe(1);await expect(approve(f)).rejects.toThrow(/suppression/)});
 it("rejects expired OAuth state and header injection",()=>{expect(validState("a","a",Date.now()-1)).toBe(false);expect(validState("a","b",Date.now()+1000)).toBe(false);expect(()=>encodeMessage({from:"a@example.org",to:"b@example.org",subject:"Hi\r\nBcc: x@example.org",text:"Hello"})).toThrow()});
});
describe("reply intelligence",()=>{
 const samples=["We are interested","Not interested","How much does it cost?","Can I see your portfolio?","Do you offer hosting?","Can you offer a discount?","Please schedule a call","Out of office","Unsubscribe","Delivery failed","Thank you"];
 it.each(samples.map((sample,i)=>[sample,categories[i]]))("classifies %s",(sample,category)=>{expect(analyzeRules(sample).category).toBe(category)});
 it("extracts explicit evidence and ignores quoted opt-out footer",()=>{const a=analyzeRules("We need an ecommerce website. Our budget is USD 500. Launch within 4 weeks. Available Friday.\nOn Monday wrote:\n> unsubscribe");expect(a.budget).toContain("USD 500");expect(a.service).toContain("ecommerce");expect(a.timeline).toContain("4 weeks");expect(a.category).not.toBe("Unsubscribe");expect(analyzeRules("What is the cost?").budget).toBe("")});
 it("falls back when AI is unavailable",async()=>{vi.stubGlobal("fetch",vi.fn(async()=>new Response(null,{status:500})));expect((await new OpenAIReplyProvider().analyze("Unsubscribe")).category).toBe("Unsubscribe")});
 it("never accepts an invented AI budget or extracted evidence",async()=>{vi.stubGlobal("fetch",vi.fn(async()=>Response.json({output:[{content:[{text:JSON.stringify({category:"Interested",requirements:"Enterprise ecommerce",service:"Website",budget:"USD 9000",timeline:"Tomorrow",availability:"Monday",nextAction:"Review reply"})}]}]})));const reply=await new OpenAIReplyProvider().analyze("We are interested.");expect(reply.budget).toBe("");expect(reply.requirements).toBe("");expect(reply.timeline).toBe("")});
});
