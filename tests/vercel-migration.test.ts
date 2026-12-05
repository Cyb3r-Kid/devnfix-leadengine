import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, connectDatabase } from "../services/db";
import { allowRequest, LeaseBusyError, withLease, withLeaseWait } from "../services/coordination";
import { enqueueTask, getTaskStatus, processBackgroundTasks, runWorkerPass } from "../services/background";
import { configurationStatus } from "../services/configuration";
import { seal, open } from "../services/crypto";
import { beginGoogle, syncGmail, sendGmail } from "../services/gmail";
import { leadInput, saveLead } from "../services/prospects";
import { runOutreach } from "../services/outreach";
import { draftInput } from "../services/message";
import {
  exportSqliteSnapshot,
  validateSnapshotIntegrity,
  vaultKeyFingerprintFromEnv,
} from "../services/sqlite-migration";

const mockState = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockState.cookieJar.get(name);
      return value ? { value } : undefined;
    },
    set: (name: string, value: string) => {
      mockState.cookieJar.set(name, value);
    },
    delete: (name: string) => {
      mockState.cookieJar.delete(name);
    },
  }),
}));

async function resetDb() {
  for (const model of [
    "BackgroundTask",
    "RateLimitBucket",
    "ExecutionLease",
    "SendJob",
    "OutreachRecipient",
    "SentEmail",
    "Approval",
    "EmailVersion",
    "EmailDraft",
    "EmailMessage",
    "Conversation",
    "CampaignLead",
    "Campaign",
    "ConsentRecord",
    "EnrichmentRecord",
    "WebsiteAudit",
    "Contact",
    "LeadSource",
    "FollowUp",
    "Meeting",
    "Deal",
    "BusinessLead",
    "SuppressionRecord",
    "Session",
    "User",
    "Workspace",
    "GmailAccount",
    "AppSettings",
    "AuditLog",
    "Notification",
    "EmailTemplate",
    "PortfolioProject",
  ]) {
    await db.$executeRawUnsafe(`DELETE FROM "${model}"`);
  }
  await db.workspace.create({ data: { id: "local", name: "Test" } });
  await db.user.create({
    data: { id: "owner", workspaceId: "local", email: "owner@example.org", name: "Owner", password: "unused" },
  });
  await db.appSettings.create({
    data: { companyName: "Devnfix", postalAddress: "Test address", countries: "Canada", dailyLimit: 50 },
  });
}

describe("serverless coordination and deployment safety", () => {
  beforeEach(async () => {
    mockState.cookieJar.clear();
    await resetDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("enforces database execution leases, expired takeover, and lease wait", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });

    const first = withLease("test-lease", async assertHeld => {
      assertHeld();
      await gate;
      return "first-done";
    });
    await new Promise(resolve => setTimeout(resolve, 40));

    await expect(withLease("test-lease", async () => "overlap")).rejects.toBeInstanceOf(LeaseBusyError);

    setTimeout(() => releaseFirst(), 120);
    await expect(withLeaseWait("test-lease", async () => "second-done", { waitMs: 2000, pollMs: 30 })).resolves.toBe(
      "second-done"
    );
    await expect(first).resolves.toBe("first-done");

    await db.executionLease.create({
      data: { id: "expired-lease", owner: "crashed", expiresAt: new Date(Date.now() - 5000) },
    });
    await expect(withLease("expired-lease", async () => "recovered")).resolves.toBe("recovered");
    expect(await db.executionLease.findUnique({ where: { id: "expired-lease" } })).toBeNull();
  });

  it("persists rate limit buckets in the database across API route calls", async () => {
    const { beginSession } = await import("../services/auth");
    await beginSession("owner");
    const { POST } = await import("../app/api/research/route");

    for (let i = 0; i < 12; i++) {
      const req = new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "suggest", industry: "Furniture", country: "Canada" }),
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
    }

    const limited = await POST(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "suggest", industry: "Furniture", country: "Canada" }),
      })
    );
    expect(limited.status).toBe(429);

    expect(await allowRequest("bucket-reset", 1, 1)).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(await allowRequest("bucket-reset", 1, 60000)).toBe(true);
    expect(await allowRequest("bucket-reset", 1, 60000)).toBe(false);
  });

  it("enforces Tavily discovery rate limits, keeps saved candidates unverified without contacts, and masks secrets on errors", async () => {
    vi.stubEnv("TAVILY_API_KEY", "tvly-route-secret-value");
    const { beginSession } = await import("../services/auth");
    await beginSession("owner");
    const { POST } = await import("../app/api/research/route");

    const fetcher = vi.fn().mockImplementation(async () =>
      Response.json({
        results: [
          {
            url: "https://nordicwood.example/contact",
            title: "Nordic Wood Studio",
            content: "Architectural joinery in Oslo",
          },
        ],
      })
    );
    vi.stubGlobal("fetch", fetcher);

    const discoverReq = () =>
      POST(
        new Request("http://localhost:3000/api/research", {
          method: "POST",
          headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
          body: JSON.stringify({
            action: "discover",
            industry: "Joinery",
            country: "Norway",
            city: "Oslo",
            businessName: "Nordic Wood",
            target: 5,
          }),
        })
      );

    const first = await discoverReq();
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      candidates: Array<{ name: string; website: string; source: string; sourceUrl: string; summary?: string }>;
    };
    expect(firstBody.candidates[0]).toMatchObject({
      name: "Nordic Wood Studio",
      website: "https://nordicwood.example",
      source: "Tavily Search",
      sourceUrl: "https://nordicwood.example/contact",
      summary: "Architectural joinery in Oslo",
    });

    const saveRes = await POST(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "saveCandidate", candidate: firstBody.candidates[0] }),
      })
    );
    expect(saveRes.status).toBe(200);
    const savedLead = await db.businessLead.findFirstOrThrow({ include: { contacts: true, sources: true } });
    expect(savedLead.websiteStatus).toBe("Website found");
    expect(savedLead.contacts).toHaveLength(0);
    expect(savedLead.sources[0]?.method).toBe("Tavily Search");

    // Save a qualified No-website + evidence-backed discovered public email prospect.
    const qualifiedCandidate = {
      name: "Oslo Joinery Works",
      industry: "Joinery",
      country: "Norway",
      city: "Oslo",
      website: "",
      websiteStatus: "No website found" as const,
      websiteEvidence: "Only directory profiles found across public sources.",
      publicEmail: "contact@oslojoinery.example",
      emailVerificationStatus: "Verified" as const, // Verify server never trusts client Valid promotion.
      emailSourceUrl: "https://www.yellowpages.example/oslo-joinery",
      emailEvidence: "Listed under Oslo Joinery Works contact@oslojoinery.example",
      sourceUrl: "https://www.yellowpages.example/oslo-joinery",
      sourceUrls: [
        "https://www.yellowpages.example/oslo-joinery",
        "https://www.hotfrog.example/oslo-joinery",
      ],
      summary: "Custom cabinet makers in Oslo.",
    };
    const saveQualified = await POST(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "saveCandidate", candidate: qualifiedCandidate }),
      })
    );
    expect(saveQualified.status).toBe(200);
    const qualifiedLead = await db.businessLead.findFirstOrThrow({
      where: { name: "Oslo Joinery Works" },
      include: { contacts: { include: { enrichments: true } }, sources: true },
    });
    expect(qualifiedLead.website).toBe("");
    expect(qualifiedLead.websiteStatus).toBe("No website found");
    expect(qualifiedLead.score).toBe(80);
    expect(qualifiedLead.contacts[0]).toMatchObject({
      email: "contact@oslojoinery.example",
      type: "Business role",
      status: "Discovered",
      sourceUrl: "https://www.yellowpages.example/oslo-joinery",
    });
    expect(qualifiedLead.contacts[0].enrichments[0].detail).toContain("contact@oslojoinery.example");
    expect(qualifiedLead.sources).toHaveLength(2);

    // Duplicate email contact cannot be linked to a second business.
    const dupEmailRes = await POST(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({
          action: "saveCandidate",
          candidate: { ...qualifiedCandidate, name: "Different Joinery", city: "Bergen" },
        }),
      })
    );
    expect(dupEmailRes.status).toBe(400);
    expect((await dupEmailRes.json()).error).toContain("already belongs");

    // Unsupported email without evidence/source cannot be saved.
    const unsupportedRes = await POST(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({
          action: "saveCandidate",
          candidate: {
            ...qualifiedCandidate,
            name: "Unsupported Studio",
            publicEmail: "info@unsupported.example",
            emailEvidence: "",
          },
        }),
      })
    );
    expect(unsupportedRes.status).toBe(400);

    for (let i = 0; i < 7; i++) {
      expect((await discoverReq()).status).toBe(200);
    }
    const discoverLimited = await discoverReq();
    expect(discoverLimited.status).toBe(429);

    vi.stubEnv("TAVILY_API_KEY", undefined);
    await db.rateLimitBucket.deleteMany({});
    const missingKeyRes = await discoverReq();
    expect(missingKeyRes.status).toBe(400);
    const missingBody = (await missingKeyRes.json()) as { error: string };
    expect(missingBody.error).toContain("Tavily");
    expect(missingBody.error).not.toContain("tvly-");
  });

  it("coordinates concurrent Gmail token refreshes and sync via database leases", async () => {
    vi.stubEnv("APP_MODE", "production");
    vi.stubEnv("EMAIL_SENDING_ENABLED", "true");
    vi.stubEnv("GOOGLE_CLIENT_ID", "fixture-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "fixture-secret");
    vi.stubEnv("APP_ORIGIN", "https://workspace.example.org");
    vi.stubEnv("VAULT_KEY", Buffer.alloc(32, 9).toString("base64"));

    await db.gmailAccount.create({
      data: {
        email: "owner@example.org",
        token: seal(JSON.stringify({ access: "stale", refresh: "refresh-1", expires: Date.now() - 1000 })),
      },
    });

    let tokenCalls = 0;
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        tokenCalls++;
        await new Promise(resolve => setTimeout(resolve, 80));
        return Response.json({ access_token: "fresh-token", expires_in: 3600 });
      }
      return Response.json({ id: "gmail-msg-1", threadId: "gmail-thread-1" });
    });
    vi.stubGlobal("fetch", fetcher);

    const [a, b] = await Promise.all([
      sendGmail({ from: "owner@example.org", to: "lead@example.org", subject: "Hello", text: "Hi there" }),
      sendGmail({ from: "owner@example.org", to: "lead2@example.org", subject: "Hello 2", text: "Hi again" }),
    ]);
    expect(a.id).toBe("gmail-msg-1");
    expect(b.id).toBe("gmail-msg-1");
    expect(tokenCalls).toBe(1);

    await db.executionLease.create({
      data: { id: "gmail-sync", owner: "other-instance", expiresAt: new Date(Date.now() + 30000) },
    });
    await expect(syncGmail()).rejects.toBeInstanceOf(LeaseBusyError);
  });

  it("validates Vercel Gmail OAuth origin, callback URI, and host matching", async () => {
    vi.stubEnv("APP_MODE", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GOOGLE_CLIENT_ID", "fixture-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "fixture-secret");
    vi.stubEnv("VAULT_KEY", Buffer.alloc(32, 8).toString("base64"));
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
    expect(() => beginGoogle("owner")).toThrow(/HTTPS Vercel domain/);

    vi.stubEnv("APP_ORIGIN", "https://leadengine.example.com");
    const started = beginGoogle("owner");
    const oauthUrl = new URL(started.url);
    expect(oauthUrl.searchParams.get("redirect_uri")).toBe("https://leadengine.example.com/api/google/callback");

    const { beginSession } = await import("../services/auth");
    await beginSession("owner");
    const { GET } = await import("../app/api/google/[action]/route");
    const { NextRequest } = await import("next/server");
    const badHostReq = new NextRequest("https://wrong.example.com/api/google/callback?state=x&code=y", {
      headers: { host: "wrong.example.com" },
    });
    const res = await GET(badHostReq, { params: Promise.resolve({ action: "callback" }) });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("Invalid+callback+host");

    const matchingHostReq = new NextRequest("https://leadengine.example.com/api/google/callback?error=access_denied", {
      headers: { host: "leadengine.example.com" },
    });
    const declinedRes = await GET(matchingHostReq, { params: Promise.resolve({ action: "callback" }) });
    expect(declinedRes.status).toBe(303);
    expect(declinedRes.headers.get("location")).toBe(
      "https://leadengine.example.com/settings?gmail=Google+connection+was+declined."
    );
  });

  it("queues and executes background tasks end-to-end with dedupe lifecycle", async () => {
    vi.stubEnv("BACKGROUND_TASKS", "worker");
    const { beginSession } = await import("../services/auth");
    await beginSession("owner");

    const { POST: researchPost } = await import("../app/api/research/route");
    const { GET: taskGet } = await import("../app/api/tasks/route");
    const { POST: workerPost } = await import("../app/api/worker/route");
    const { NextRequest } = await import("next/server");

    const res1 = await researchPost(
      new Request("http://localhost:3000/api/research", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "suggest", industry: "Architecture", country: "Canada" }),
      })
    );
    expect(res1.status).toBe(202);
    const queued1 = (await res1.json()) as { queued: boolean; taskId: string };
    expect(queued1.queued).toBe(true);

    // Active dedupe key returns existing queued task.
    const dupA = await enqueueTask("queue", {}, "queue");
    const dupB = await enqueueTask("queue", {}, "queue");
    expect(dupA.id).toBe(dupB.id);

    const pass = await runWorkerPass();
    expect(pass.tasksProcessed).toBeGreaterThanOrEqual(2);

    const taskRes = await taskGet(new NextRequest(`http://localhost:3000/api/tasks?id=${queued1.taskId}`));
    expect(taskRes.status).toBe(200);
    const statusBody = (await taskRes.json()) as { status: string; result: { message: string } };
    expect(statusBody.status).toBe("Completed");
    expect(statusBody.result.message).toContain("rule-based");

    // Completed task cleared dedupeKey so the same key can be re-queued cleanly.
    const dupC = await enqueueTask("queue", {}, "queue");
    expect(dupC.id).not.toBe(dupA.id);

    vi.stubEnv("WORKER_SECRET", "12345678901234567890123456789012");
    const workerRes = await workerPost(
      new Request("http://localhost:3000/api/worker", {
        method: "POST",
        headers: { authorization: "Bearer 12345678901234567890123456789012" },
      })
    );
    expect(workerRes.status).toBe(202);

    // Queue an outreach simulation send in worker mode.
    const lead = await db.$transaction(tx =>
      saveLead(
        tx,
        leadInput.parse({
          name: "Worker Studio",
          country: "Canada",
          city: "Toronto",
          email: "hello@worker.example",
          sourceUrl: "https://worker.example/contact",
        })
      )
    );
    await db.consentRecord.create({
      data: {
        leadId: lead.id,
        email: "hello@worker.example",
        country: "Canada",
        basis: "Owner fixture",
        evidence: "Test fixture",
      },
    });
    const mail = draftInput.parse({
      leadId: lead.id,
      to: "hello@worker.example",
      subject: "Hello {{business_name}}",
      body: "Checking website requirements.",
    });
    const draft = (await runOutreach({ action: "save", input: mail }, "owner")) as { id: string; revision: number };
    const version = (await runOutreach(
      { action: "preview", id: draft.id, revision: draft.revision },
      "owner"
    )) as { digest: string };
    await runOutreach(
      { action: "approve", id: draft.id, revision: draft.revision, digest: version.digest, acknowledged: true },
      "owner"
    );

    const { POST: outreachPost } = await import("../app/api/outreach/route");
    const sendQueued = await outreachPost(
      new Request("http://localhost:3000/api/outreach", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "send", id: draft.id, revision: draft.revision, digest: version.digest }),
      })
    );
    expect(sendQueued.status).toBe(202);
    const queuedSend = (await sendQueued.json()) as { taskId: string };
    await processBackgroundTasks(10);
    const doneSend = await getTaskStatus(queuedSend.taskId);
    expect(doneSend?.status).toBe("Completed");
    expect(doneSend?.result).toMatchObject({ status: "Simulated" });
  });

  it("blocks SQLite, missing VAULT_KEY, and disk backup on Vercel", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("DATABASE_URL", "file:./data/should-not-use.db");
    vi.stubEnv("VAULT_KEY", undefined);

    expect(() => connectDatabase()).toThrow(/PostgreSQL DATABASE_URL/);
    expect(() => seal("secret")).toThrow(/VAULT_KEY is required/);
    expect(configurationStatus()).toMatchObject({
      localBackupSupported: false,
      localVaultAvailable: false,
      workerMode: "external-worker",
    });

    const { beginSession } = await import("../services/auth");
    await beginSession("owner");
    const { POST: workspacePost } = await import("../app/api/workspace/route");
    const backupRes = await workspacePost(
      new Request("http://localhost:3000/api/workspace", {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ action: "backup" }),
      })
    );
    expect(backupRes.status).toBe(400);
    expect((await backupRes.json()).error).toContain("Local SQLite backups are disabled");
  });

  it("exports legacy SQLite read-only with integrity digests and detects tampering", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "leadengine-export-test-"));
    try {
      const dbFile = path.join(dir, "legacy.db");
      const vaultFile = path.join(dir, "vault.key");
      const keyBytes = Buffer.alloc(32, 7);
      writeFileSync(vaultFile, keyBytes);
      vi.stubEnv("VAULT_KEY", keyBytes.toString("base64"));

      const sqlite = new DatabaseSync(dbFile);
      sqlite.exec(readFileSync("prisma/migrations/202612040001_baseline/migration.sql", "utf8"));
      sqlite.exec(readFileSync("prisma/migrations/202612040002_workflows/migration.sql", "utf8"));
      sqlite.exec(readFileSync("prisma/migrations/202612040003_queue_relation/migration.sql", "utf8"));
      sqlite.exec(`
        INSERT INTO Workspace (id, name) VALUES ('local', 'Devnfix');
        INSERT INTO User (id, workspaceId, email, name, password, role) VALUES ('legacy-owner', 'local', 'owner@example.org', 'Owner', 'hash123', 'Owner');
        INSERT INTO AppSettings (id, companyName, dailyLimit, notifications, emergencyStop) VALUES ('local', 'Devnfix', 5, 1, 0);
        INSERT INTO BusinessLead (id, identity, name, archived, createdAt) VALUES ('legacy-lead', 'domain:legacy.example', 'Legacy Co', 0, '2026-12-04 17:10:00');
      `);
      sqlite.close();

      const snapshot = exportSqliteSnapshot(dbFile, { vaultKeyFile: vaultFile });
      expect(snapshot.counts.User).toBe(1);
      expect(snapshot.counts.ExecutionLease).toBe(0);
      expect(snapshot.tables.BusinessLead[0].archived).toBe(false);
      expect(snapshot.tables.BusinessLead[0].createdAt).toBe("2026-12-04T17:10:00.000Z");
      expect(snapshot.vaultFingerprint).toBe(vaultKeyFingerprintFromEnv(keyBytes.toString("base64")));
      expect(() => validateSnapshotIntegrity(snapshot)).not.toThrow();

      // Detect integrity tampering.
      const tampered = structuredClone(snapshot);
      tampered.tables.BusinessLead[0].name = "Tampered Co";
      expect(() => validateSnapshotIntegrity(tampered)).toThrow(/checksum mismatch/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
