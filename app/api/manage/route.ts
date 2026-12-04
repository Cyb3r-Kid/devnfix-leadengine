import { z } from "zod";
import { db } from "@/services/db";
import { assertOrigin, requireOwner } from "@/services/auth";
import { analyzeConversation, enqueueTask, isBackgroundWorkerEnabled } from "@/services/background";
import { approveCampaign, invalidateCampaign, processQueue, generateCampaign } from "@/services/campaigns";
import { analyzeRules } from "@/services/intelligence";
import { OutreachError } from "@/services/outreach";
import { demoMode } from "@/services/mode";
import { scoreLead } from "@/services/scoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    assertOrigin(req);
  } catch {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  const user = await requireOwner().catch(() => null);
  if (!user) return Response.json({ error: "Owner permission required." }, { status: 403 });
  try {
    const raw = await req.text();
    if (raw.length > 100000) return Response.json({ error: "Request too large." }, { status: 413 });
    const data = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
    const action = z.string().parse(data.action),
      id = z.string().max(100).parse(data.id ?? "");

    if (isBackgroundWorkerEnabled()) {
      if (action === "generateCampaign") {
        z.string().min(1).parse(id);
        const task = await enqueueTask(
          "campaign-generate",
          { campaignId: id, reviewer: user.id },
          "campaign-generate:" + id
        );
        await db.auditLog.create({ data: { action, entityId: id, detail: user.id } });
        return Response.json(
          { queued: true, taskId: task.id, result: "Campaign preview generation queued for background worker." },
          { status: 202 }
        );
      }
      if (action === "processQueue") {
        const task = await enqueueTask("queue", {}, "queue");
        await db.auditLog.create({ data: { action, entityId: id, detail: user.id } });
        return Response.json(
          { queued: true, taskId: task.id, result: "Queue processing queued for background worker." },
          { status: 202 }
        );
      }
      if (action === "analyze" && process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL) {
        z.string().min(1).parse(id);
        const task = await enqueueTask("reply-analyze", { conversationId: id }, "reply-analyze:" + id);
        await db.auditLog.create({ data: { action, entityId: id, detail: user.id } });
        return Response.json(
          { queued: true, taskId: task.id, result: "Reply analysis queued for background worker." },
          { status: 202 }
        );
      }
    }

    let result: unknown = "Saved.";
    if (action === "approveCampaign") result = await approveCampaign(id, user.id);
    else if (action === "generateCampaign") result = await generateCampaign(id, user.id);
    else if (action === "processQueue") result = await processQueue();
    else if (action === "scoreLead") {
      const lead = await db.businessLead.findUniqueOrThrow({ where: { id }, include: { contacts: true } });
      const score = scoreLead(lead, lead.contacts);
      await db.businessLead.update({ where: { id }, data: { score } });
      result = "Lead score updated to " + score + "/100.";
    } else if (action === "stop")
      await db.appSettings.update({ where: { id: "local" }, data: { emergencyStop: z.boolean().parse(data.enabled) } });
    else if (action === "campaignState") {
      const status = z.enum(["Paused", "Active", "Cancelled"]).parse(data.status);
      await db.$transaction(async tx => {
        const c = await tx.campaign.findUniqueOrThrow({ where: { id } });
        if (status === "Active" && c.approvedRevision !== c.revision)
          throw new OutreachError("Approve the current campaign first.");
        await tx.campaign.update({ where: { id }, data: { status } });
        if (status === "Cancelled") await invalidateCampaign(tx, id);
        if (status === "Cancelled") await tx.campaign.update({ where: { id }, data: { status } });
      });
    } else if (action === "followupDone")
      await db.followUp.update({ where: { id }, data: { completed: z.boolean().parse(data.completed) } });
    else if (action === "meeting") {
      const values = z
        .object({
          leadId: z.string().min(1),
          title: z.string().trim().min(1).max(200),
          startsAt: z.coerce.date(),
          duration: z.coerce.number().int().min(5).max(480),
          url: z.union([z.url().refine(s => /^https?:\/\//.test(s)), z.literal("")]).default(""),
          notes: z.string().max(5000).default(""),
          status: z.enum(["Scheduled", "Completed", "Cancelled"]).default("Scheduled"),
        })
        .parse(data);
      if (id) await db.meeting.update({ where: { id }, data: values });
      else await db.meeting.create({ data: values });
    } else if (action === "deal") {
      const values = z
        .object({
          leadId: z.string().min(1),
          title: z.string().trim().min(1).max(200),
          value: z.coerce.number().finite().min(0).max(1e9),
          currency: z.string().regex(/^[A-Z]{3}$/),
          stage: z.enum(["Qualified", "Proposal", "Negotiation", "Won", "Lost"]),
          notes: z.string().max(5000).default(""),
        })
        .parse(data);
      await db.$transaction(async tx => {
        if (id) await tx.deal.update({ where: { id }, data: values });
        else await tx.deal.create({ data: values });
        if (values.stage === "Won")
          await tx.businessLead.update({ where: { id: values.leadId }, data: { status: "Converted" } });
      });
    } else if (action === "analyze") {
      result = await analyzeConversation(id);
    } else if (action === "demoReply") {
      if (!demoMode()) throw new OutreachError("Demo replies are available only in demo mode.");
      const lead = await db.businessLead.findUniqueOrThrow({ where: { id }, include: { contacts: true } });
      const body = z.string().min(1).max(20000).parse(data.body),
        sender = lead.contacts[0]?.email;
      if (!sender) throw new OutreachError("Add a contact first.");
      const threadId = "demo-incoming-" + crypto.randomUUID();
      await db.$transaction(async tx => {
        await tx.conversation.create({
          data: {
            threadId,
            leadId: id,
            subject: "[DEMO] Reply from " + lead.name,
            status: analyzeRules(body).category,
            messages: {
              create: {
                id: crypto.randomUUID(),
                sender,
                recipient: "owner@demo.example",
                subject: "[DEMO] Business enquiry",
                body,
                original: "Demo input",
                attachments: "[]",
                receivedAt: new Date(),
              },
            },
          },
        });
        if (analyzeRules(body).category === "Unsubscribe")
          await tx.suppressionRecord.upsert({
            where: { email: sender },
            create: { email: sender, reason: "Demo unsubscribe" },
            update: { reason: "Demo unsubscribe" },
          });
      });
    } else throw new OutreachError("Unknown action.");
    await db.auditLog.create({ data: { action, entityId: id, detail: user.id } });
    return Response.json({ result });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof z.ZodError
            ? error.issues.map(i => i.path + " " + i.message).join(", ")
            : error instanceof OutreachError
              ? error.message
              : "Could not save. Check inputs, linked records and current status.",
      },
      { status: 400 }
    );
  }
}
