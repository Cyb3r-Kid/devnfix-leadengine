import { NextRequest, NextResponse } from "next/server";
import { assertOrigin, origin, requireOwner } from "../../../../services/auth";
import { enqueueTask, isBackgroundWorkerEnabled } from "../../../../services/background";
import { LeaseBusyError } from "../../../../services/coordination";
import { beginGoogle, disconnectGoogle, finishGoogle, syncGmail, fetchGmailThread } from "../../../../services/gmail";
import { demoMode } from "../../../../services/mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ action: string }> };
const key = "lead_google_state";
const cookieOptions = () => ({
  httpOnly: true,
  secure: origin().startsWith("https:"),
  sameSite: "lax" as const,
  path: "/api/google/callback",
  maxAge: 600,
});
function safeError(error: unknown) {
  if (error instanceof LeaseBusyError) return error.message;
  const message = error instanceof Error ? error.message : "";
  return /^(Google |Gmail |Invalid |Connect Gmail|Set GOOGLE_|Set APP_ORIGIN|Sign in required|Grant both|Reconnect the Gmail|Local credentials removed)/.test(
    message
  )
    ? message
    : "Gmail operation failed. Check your connection and Settings.";
}
export async function POST(req: NextRequest, context: Context) {
  try {
    assertOrigin(req);
  } catch {
    return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  }
  const user = await requireOwner().catch(() => null);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  try {
    const { action } = await context.params;
    if (action === "connect") {
      const auth = beginGoogle(user.id);
      const response = NextResponse.redirect(auth.url, 303);
      response.cookies.set(key, auth.cookie, cookieOptions());
      return response;
    }
    if (action === "disconnect") {
      await disconnectGoogle();
      return NextResponse.json({ connected: false });
    }
    if (action === "sync") {
      if (isBackgroundWorkerEnabled() && !demoMode()) {
        const task = await enqueueTask("gmail-sync", {}, "gmail-sync");
        return NextResponse.json(
          { queued: true, taskId: task.id, added: 0, message: "Gmail sync queued for background worker." },
          { status: 202 }
        );
      }
      return NextResponse.json(await syncGmail());
    }
    return NextResponse.json({ error: "Unknown Gmail action." }, { status: 404 });
  } catch (error) {
    return NextResponse.json(
      { error: safeError(error) },
      { status: error instanceof LeaseBusyError ? 409 : 400 }
    );
  }
}
export async function GET(req: NextRequest, context: Context) {
  const { action } = await context.params;
  if (action === "thread") {
    if (!(await requireOwner().catch(() => null))) {
      return NextResponse.json({ error: "Owner permission required." }, { status: 403 });
    }
    const id = req.nextUrl.searchParams.get("id") ?? "";
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id)) {
      return NextResponse.json({ error: "Invalid thread identifier." }, { status: 400 });
    }
    try {
      return NextResponse.json(await fetchGmailThread(id), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json({ error: safeError(error) }, { status: 400 });
    }
  }
  if (action !== "callback") return NextResponse.json({ error: "Use POST for this action." }, { status: 405 });
  const destination = new URL("/settings", origin());
  try {
    if (req.headers.get("host") !== new URL(origin()).host) {
      throw new Error("Invalid callback host.");
    }
    const user = await requireOwner();
    if (req.nextUrl.searchParams.has("error")) throw new Error("Google connection was declined.");
    await finishGoogle(
      user.id,
      req.nextUrl.searchParams.get("state") || "",
      req.nextUrl.searchParams.get("code") || "",
      req.cookies.get(key)?.value || ""
    );
    destination.searchParams.set("gmail", "Connected");
  } catch (error) {
    destination.searchParams.set("gmail", safeError(error));
  }
  const response = NextResponse.redirect(destination, 303);
  response.cookies.set(key, "", { ...cookieOptions(), maxAge: 0 });
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  return response;
}
