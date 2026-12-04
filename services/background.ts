import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "./db";
import { generateCampaign, processQueue } from "./campaigns";
import { LeaseBusyError } from "./coordination";
import { syncGmail } from "./gmail";
import { senderAddress } from "./gmail-protocol";
import { analyzeRules, replyProvider } from "./intelligence";
import { operations, OutreachError, runOutreach } from "./outreach";
import { InputError, researchCommands, runResearch } from "./research-operations";

export const isBackgroundWorkerEnabled = () =>
  process.env.VERCEL === "1" || process.env.BACKGROUND_TASKS === "worker";

export type TaskKind =
  | "gmail-sync"
  | "research"
  | "outreach"
  | "campaign-generate"
  | "queue"
  | "reply-analyze";

const SAFE_ERROR_PATTERN =
  /^(Google |Gmail |Invalid |Connect Gmail|Set GOOGLE_|Set APP_ORIGIN|Sign in required|Grant both|Reconnect the Gmail|Local credentials removed|Configure a Brave|Brave Search returned HTTP|Website (points|exceeds|redirect|lookup)|Choose a public website|This site's robots|Unable to confirm the site's robots|The website (returned|did not)|Another website audit|Check CSV row|Import 1 to 500|Email already belongs|This operation is already running)/;

export function safeTaskError(error: unknown): string {
  if (error instanceof InputError || error instanceof OutreachError || error instanceof LeaseBusyError) {
    return error.message;
  }
  const message = error instanceof Error ? error.message : "";
  return SAFE_ERROR_PATTERN.test(message)
    ? message
    : "Background task failed. Check workspace configuration and logs.";
}

export async function analyzeConversation(id: string) {
  const c = await db.conversation.findUniqueOrThrow({
    where: { id },
    include: { messages: { orderBy: { receivedAt: "desc" }, take: 1 } },
  });
  const body = c.messages[0]?.body ?? "";
  const result = await replyProvider().analyze(body);
  const rules = analyzeRules(body);
  // Suggestions never send, book, commit pricing or change pipeline automatically.
  if (rules.category === "Unsubscribe") {
    const email = senderAddress(c.messages[0]?.sender ?? "");
    if (email) {
      await db.$transaction([
        db.suppressionRecord.upsert({
          where: { email },
          create: { email, reason: "Unsubscribe" },
          update: { reason: "Unsubscribe" },
        }),
        db.conversation.update({ where: { id }, data: { status: "Unsubscribe" } }),
      ]);
    }
  }
  return result;
}

export async function enqueueTask(kind: TaskKind, payload: unknown = {}, dedupeKey?: string) {
  const data = { kind, payload: JSON.stringify(payload), dedupeKey };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await db.backgroundTask.create({ data });
    } catch (error) {
      const isUnique =
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") ||
        (error as { code?: string }).code === "P2002";
      if (!isUnique || !dedupeKey) throw error;
      const existing = await db.backgroundTask.findUnique({ where: { dedupeKey } });
      if (existing && ["Queued", "Processing"].includes(existing.status)) return existing;
      if (existing) {
        await db.backgroundTask.updateMany({
          where: { id: existing.id, status: { in: ["Completed", "Failed"] } },
          data: { dedupeKey: null },
        });
        continue;
      }
    }
  }
  return db.backgroundTask.findUniqueOrThrow({ where: { dedupeKey: dedupeKey! } });
}

async function executeTask(task: { id: string; kind: string; payload: string }): Promise<unknown> {
  const raw = JSON.parse(task.payload || "{}");
  switch (task.kind as TaskKind) {
    case "gmail-sync":
      return syncGmail();
    case "research":
      return runResearch(researchCommands.parse(raw));
    case "outreach": {
      const parsed = z.object({ data: operations, reviewer: z.string().min(1) }).parse(raw);
      return runOutreach(parsed.data, parsed.reviewer);
    }
    case "campaign-generate": {
      const parsed = z.object({ campaignId: z.string().min(1), reviewer: z.string().min(1) }).parse(raw);
      return generateCampaign(parsed.campaignId, parsed.reviewer);
    }
    case "queue":
      return processQueue();
    case "reply-analyze": {
      const parsed = z.object({ conversationId: z.string().min(1) }).parse(raw);
      return { result: await analyzeConversation(parsed.conversationId) };
    }
    default:
      throw new InputError(`Unsupported background task kind: ${task.kind}`);
  }
}

export async function processBackgroundTasks(limit = 5) {
  const queued = await db.backgroundTask.findMany({
    where: { status: "Queued" },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  const processed: { id: string; kind: string; status: string }[] = [];

  for (const candidate of queued) {
    const claimed = await db.backgroundTask.updateMany({
      where: { id: candidate.id, status: "Queued" },
      data: { status: "Processing" },
    });
    if (claimed.count !== 1) continue;

    try {
      const result = await executeTask(candidate);
      await db.backgroundTask.update({
        where: { id: candidate.id },
        data: {
          status: "Completed",
          result: JSON.stringify(result ?? null),
          error: "",
          dedupeKey: null,
        },
      });
      processed.push({ id: candidate.id, kind: candidate.kind, status: "Completed" });
    } catch (error) {
      await db.backgroundTask.update({
        where: { id: candidate.id },
        data: {
          status: "Failed",
          error: safeTaskError(error),
          dedupeKey: null,
        },
      });
      processed.push({ id: candidate.id, kind: candidate.kind, status: "Failed" });
    }
  }

  return processed;
}

export async function runWorkerPass() {
  const tasks = await processBackgroundTasks(10);
  const queue = await processQueue();
  return {
    tasksProcessed: tasks.length,
    tasks,
    queue,
  };
}

export async function getTaskStatus(id: string) {
  const task = await db.backgroundTask.findUnique({ where: { id } });
  if (!task) return null;
  let parsedResult: unknown = null;
  if (task.result) {
    try {
      parsedResult = JSON.parse(task.result);
    } catch {
      parsedResult = task.result;
    }
  }
  return {
    id: task.id,
    kind: task.kind,
    status: task.status,
    result: parsedResult,
    error: task.error || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

export async function listRecentTasks(limit = 20) {
  return db.backgroundTask.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      kind: true,
      status: true,
      error: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}
