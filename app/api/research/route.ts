import { NextResponse } from "next/server";
import { assertOrigin, requireOwner } from "@/services/auth";
import { enqueueTask, isBackgroundWorkerEnabled } from "@/services/background";
import { allowRequest, LeaseBusyError } from "@/services/coordination";
import { InputError, researchCommands, runResearch } from "@/services/research-operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    assertOrigin(req);
  } catch {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await requireOwner().catch(() => null);
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const length = Number(req.headers.get("content-length"));
  if (length > 1_200_000) return NextResponse.json({ error: "Request size exceeds the limit." }, { status: 413 });
  const raw = await req.text();
  if (raw.length > 1_200_000) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  const parsed = researchCommands.safeParse(
    (() => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })()
  );
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  }
  const input = parsed.data;
  try {
    if (["discover", "verify", "audit", "suggest"].includes(input.action)) {
      if (!(await allowRequest("research:" + user.id, 12, 60000))) {
        return NextResponse.json(
          { error: "Research request limit reached. Try again in one minute." },
          { status: 429 }
        );
      }
      if (input.action === "discover" && !(await allowRequest("discover:" + user.id, 8, 60000))) {
        return NextResponse.json(
          { error: "Discovery request limit reached. Try again in one minute." },
          { status: 429 }
        );
      }
      if (isBackgroundWorkerEnabled()) {
        const dedupeKey =
          input.action === "audit"
            ? "research:audit:" + input.leadId
            : input.action === "verify"
              ? "research:verify:" + input.contactId
              : undefined;
        const task = await enqueueTask("research", input, dedupeKey);
        return NextResponse.json(
          { queued: true, taskId: task.id, message: "Research task queued for background worker." },
          { status: 202 }
        );
      }
    }
    return NextResponse.json(await runResearch(input));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Allow known service messages while excluding raw DNS, database and provider details.
    const safe =
      error instanceof InputError ||
      error instanceof LeaseBusyError ||
      /^(Configure a Tavily|Tavily |Website (points|exceeds|redirect|lookup)|Choose a public website|This site's robots|Unable to confirm the site's robots|The website (returned|did not)|Another website audit|Check CSV row|Import 1 to 500|Email already belongs)/.test(
        message
      );
    const status =
      error instanceof LeaseBusyError ? 409 : /^Tavily rate limit reached/.test(message) ? 429 : 400;
    return NextResponse.json(
      {
        error: safe
          ? message
          : "The operation could not be completed. Check the input and connection, then retry.",
      },
      { status }
    );
  }
}
