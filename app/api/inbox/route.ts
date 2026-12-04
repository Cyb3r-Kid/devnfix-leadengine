import { NextRequest, NextResponse } from "next/server";
import { assertOrigin, requireUser, requireOwner } from "../../../services/auth";
import {categories} from "../../../services/intelligence";
import { db } from "../../../services/db";
import { senderAddress } from "../../../services/gmail-protocol";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const statuses:readonly string[] = ["New reply",...categories];
export async function GET() {
  if (!await requireUser().catch(() => null)) return NextResponse.json({error:"Sign in required."}, {status:401});
  const records = await db.conversation.findMany({ include: { messages: {orderBy:{receivedAt:"asc"}} }, orderBy:{createdAt:"desc"} });
  const outgoing = await db.sentEmail.findMany({ select:{gmailThreadId:true,gmailMessageId:true,fromEmail:true,recipient:true,subject:true,body:true,sentAt:true,status:true} });
  return NextResponse.json({conversations:records, outgoing}, {headers:{"Content-Disposition":'attachment; filename="conversation-history.json"',"Cache-Control":"no-store"}});
}
export async function POST(req: NextRequest) {
  try { assertOrigin(req); } catch { return NextResponse.json({error:"Invalid origin."},{status:403}); }
  const user = await requireOwner().catch(() => null);
  if (!user) return NextResponse.json({error:"Sign in required."},{status:401});
  const data = await req.formData();
  const id = String(data.get("id") || ""), status = String(data.get("status") || "");
  if (!statuses.includes(status)) return NextResponse.json({error:"Select a conversation status."},{status:400});
  try {
    await db.$transaction(async tx => {
      const conversation = await tx.conversation.findUniqueOrThrow({ where:{id}, include:{messages:{orderBy:{receivedAt:"desc"},take:1}} });
      if (status === "Unsubscribe") {
        const sender = senderAddress(conversation.messages[0]?.sender ?? "");
        if (!sender) throw new Error("Missing sender");
        await tx.suppressionRecord.upsert({where:{email:sender},create:{email:sender,reason:"Unsubscribe"},update:{reason:"Unsubscribe"}});
      }
      await tx.conversation.update({where:{id},data:{status}});
      if (status === "Interested" && conversation.leadId) {
        await tx.businessLead.updateMany({where:{id:conversation.leadId,status:{notIn:["Qualified","Converted"]}},data:{status:"Interested"}});
      }
      await tx.auditLog.create({data:{action:"Classified conversation",entityId:id,detail:user.id + " · " + status}});
    });
  } catch { return NextResponse.json({error:"Could not update conversation. Check the sender and refresh."},{status:400}); }
  return NextResponse.redirect(new URL("/inbox?thread=" + encodeURIComponent(id), req.url),303);
}
