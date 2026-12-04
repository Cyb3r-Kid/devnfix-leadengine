export async function readApiResult<T = Record<string, unknown>>(
  res: Response,
  signal?: AbortSignal
): Promise<T> {
  const payload = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Operation failed.");
  }
  if (res.status === 202 && payload.queued === true && typeof payload.taskId === "string") {
    const deadline = Date.now() + 12000;
    let lastStatus = "Queued";
    while (Date.now() < deadline && !signal?.aborted) {
      await new Promise(resolve => setTimeout(resolve, 400));
      if (signal?.aborted) break;
      const poll = await fetch(`/api/tasks?id=${encodeURIComponent(payload.taskId)}`, {
        cache: "no-store",
        signal,
      });
      if (!poll.ok) break;
      const task = (await poll.json()) as {
        status: string;
        result?: Record<string, unknown> | null;
        error?: string | null;
      };
      lastStatus = task.status;
      if (task.status === "Completed") {
        return (task.result ?? { message: payload.message ?? "Completed." }) as T;
      }
      if (task.status === "Failed") {
        throw new Error(task.error || "Background task failed.");
      }
    }
    return {
      ...payload,
      status: lastStatus,
      message:
        typeof payload.message === "string"
          ? payload.message
          : "Queued for background worker. Refresh shortly once the worker finishes.",
    } as T;
  }
  return payload as T;
}
