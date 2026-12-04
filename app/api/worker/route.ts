import { timingSafeEqual } from "node:crypto";
import { enqueueTask, isBackgroundWorkerEnabled } from "@/services/background";
import { processQueue } from "@/services/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const expected = process.env.WORKER_SECRET;
  const received = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (
    !expected ||
    expected.length < 32 ||
    Buffer.byteLength(expected) !== Buffer.byteLength(received) ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(received))
  ) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    if (isBackgroundWorkerEnabled()) {
      const task = await enqueueTask("queue", {}, "queue");
      return Response.json({ queued: true, taskId: task.id }, { status: 202 });
    }
    return Response.json(await processQueue());
  } catch {
    return Response.json({ error: "Worker failed; inspect queue." }, { status: 503 });
  }
}
