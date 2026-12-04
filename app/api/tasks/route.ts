import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "../../../services/auth";
import { getTaskStatus, listRecentTasks } from "../../../services/background";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await requireUser().catch(() => null))) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ tasks: await listRecentTasks() }, { headers: { "Cache-Control": "no-store" } });
  }
  const parsed = z.string().min(1).max(100).safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid task identifier." }, { status: 400 });
  }
  const task = await getTaskStatus(parsed.data);
  if (!task) {
    return NextResponse.json({ error: "Task not found." }, { status: 404 });
  }
  return NextResponse.json(task, { headers: { "Cache-Control": "no-store" } });
}
