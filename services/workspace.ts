import {db} from "./db";
import {demoMode} from "./mode";
import {configurationStatus} from "./configuration";
export async function workspaceData(){
 const [leads,campaigns,portfolio,conversations,settings,account,suppressions,notifications,niches,drafts,sent,history,templates]=await Promise.all([
 db.businessLead.findMany({orderBy:{createdAt:"desc"},include:{contacts:true,members:true,sources:true,reminders:true,consents:true,audits:{take:1,orderBy:{createdAt:"desc"}}}}),
 db.campaign.findMany({include:{members:true},orderBy:{createdAt:"desc"}}),db.portfolioProject.findMany({orderBy:{createdAt:"asc"}}),
 db.conversation.findMany({include:{messages:{select:{id:true,sender:true,recipient:true,subject:true,body:true,attachments:true,receivedAt:true},orderBy:{receivedAt:"asc"}}},orderBy:{createdAt:"desc"}}),
 db.appSettings.findUnique({where:{id:"local"}}),db.gmailAccount.findFirst({select:{email:true,syncedAt:true}}),db.suppressionRecord.findMany(),db.notification.findMany({take:100,orderBy:{createdAt:"desc"}}),db.niche.findMany(),db.emailDraft.findMany({select:{id:true,leadId:true,campaignId:true,status:true,revision:true,createdAt:true,versions:{orderBy:{revision:"desc"},take:1,select:{revision:true,payload:true,digest:true}}}}),db.sentEmail.findMany({select:{id:true,leadId:true,campaignId:true,recipient:true,subject:true,status:true,sentAt:true}}),db.auditLog.findMany({orderBy:{createdAt:"desc"},take:200}),db.emailTemplate.findMany({select:{id:true,name:true}})]);
 const [meetings,deals,jobs]=await Promise.all([db.meeting.findMany({include:{lead:{select:{name:true}}},orderBy:{startsAt:"asc"}}),db.deal.findMany({include:{lead:{select:{name:true}}}}),db.sendJob.findMany({orderBy:{createdAt:"desc"},take:200})]);
 return {leads,campaigns,portfolio,conversations,settings,account,suppressions,notifications,niches,drafts,sent,history,templates,meetings,deals,jobs,demo:demoMode(),configuration:configurationStatus(),integrations:{google:!!(process.env.GOOGLE_CLIENT_ID&&process.env.GOOGLE_CLIENT_SECRET),search:!!process.env.BRAVE_SEARCH_API_KEY,gemini:!!process.env.GEMINI_API_KEY,verification:!!process.env.HUNTER_API_KEY}}
}
export type WorkspaceData=Awaited<ReturnType<typeof workspaceData>>;

