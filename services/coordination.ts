import { randomUUID } from "node:crypto";
import { db } from "./db";

export class LeaseBusyError extends Error {}

export async function withLease<T>(
  id: string,
  work: (assertHeld: () => void) => Promise<T>,
  duration = 120000,
  busyMessage = "This operation is already running. Try again shortly."
): Promise<T> {
  const owner = randomUUID();
  const expiresAt = new Date(Date.now() + duration);
  let acquired = false;
  try {
    await db.executionLease.create({ data: { id, owner, expiresAt } });
    acquired = true;
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    acquired =
      (
        await db.executionLease.updateMany({
          where: { id, expiresAt: { lt: new Date() } },
          data: { owner, expiresAt },
        })
      ).count === 1;
  }
  if (!acquired) throw new LeaseBusyError(busyMessage);

  let held = true;
  const heartbeat = setInterval(() => {
    void db.executionLease
      .updateMany({
        where: { id, owner },
        data: { expiresAt: new Date(Date.now() + duration) },
      })
      .then(result => {
        if (result.count !== 1) held = false;
      })
      .catch(() => {
        held = false;
      });
  }, Math.max(1000, Math.floor(duration / 3)));
  heartbeat.unref();

  try {
    return await work(() => {
      if (!held) throw new Error("Operation lease lost; manual review may be required.");
    });
  } finally {
    clearInterval(heartbeat);
    try {
      await db.executionLease.deleteMany({ where: { id, owner } });
    } catch {
      // Lease expires naturally if cleanup fails after work finished.
    }
  }
}

export async function withLeaseWait<T>(
  id: string,
  work: (assertHeld: () => void) => Promise<T>,
  options: { duration?: number; waitMs?: number; pollMs?: number; busyMessage?: string } = {}
): Promise<T> {
  const duration = options.duration ?? 30000;
  const waitMs = options.waitMs ?? 5000;
  const pollMs = options.pollMs ?? 200;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      return await withLease(id, work, duration, options.busyMessage);
    } catch (error) {
      if (!(error instanceof LeaseBusyError) || Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
  }
}

export async function allowRequest(id: string, limit: number, windowMs: number): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(async tx => {
        const now = new Date();
        const nextReset = new Date(now.getTime() + windowMs);
        await tx.rateLimitBucket.updateMany({
          where: { id, resetsAt: { lte: now } },
          data: { count: 0, resetsAt: nextReset },
        });
        const bucket = await tx.rateLimitBucket.upsert({
          where: { id },
          create: { id, count: 1, resetsAt: nextReset },
          update: { count: { increment: 1 } },
        });
        return bucket.count <= limit;
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002" && attempt < 2) continue;
      throw error;
    }
  }
  return false;
}
