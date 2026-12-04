import { z } from "zod";
import { requireUser, requireOwner, assertOrigin } from "../../../services/auth";
import { enqueueTask, isBackgroundWorkerEnabled } from "../../../services/background";
import { LeaseBusyError } from "../../../services/coordination";
import { demoMode, liveSendingEnabled } from "../../../services/mode";
import { operations, OutreachError, runOutreach, studioData } from "../../../services/outreach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireUser();
  } catch {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }
  return Response.json(await studioData(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  try {
    assertOrigin(req);
  } catch {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  const user = await requireOwner().catch(() => null);
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "JSON required." }, { status: 415 });
  const body = await req.text();
  if (Buffer.byteLength(body) > 500000) return Response.json({ error: "Message exceeds the size limit." }, { status: 413 });
  try {
    const data = operations.parse(JSON.parse(body));
    if (isBackgroundWorkerEnabled() && ["send", "test"].includes(data.action)) {
      if (!demoMode() && !liveSendingEnabled()) {
        throw new OutreachError(
          "Live email sending is disabled. The owner must explicitly enable EMAIL_SENDING_ENABLED."
        );
      }
      const key =
        "id" in data && "revision" in data
          ? `outreach:${data.action}:${data.id}:${data.revision}`
          : undefined;
      const task = await enqueueTask("outreach", { data, reviewer: user.id }, key);
      return Response.json(
        { queued: true, taskId: task.id, status: "Queued", message: "Outreach action queued for background worker." },
        { status: 202 }
      );
    }
    return Response.json(await runOutreach(data, user.id));
  } catch (error) {
    if (error instanceof z.ZodError)
      return Response.json({ error: error.issues.map(i => i.path.join(".") + " " + i.message).join(" · ") }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON." }, { status: 400 });
    if (error instanceof OutreachError || error instanceof LeaseBusyError)
      return Response.json({ error: error.message }, { status: 409 });
    return Response.json(
      { error: "The operation could not finish. Check the queue and Gmail connection before trying again." },
      { status: 503 }
    );
  }
}
