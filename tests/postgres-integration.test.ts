import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword, matches } from "../services/auth";
import { open, seal } from "../services/crypto";
import { connectDatabase } from "../services/db";
import { digest } from "../services/message";
import {
  dryRunPostgresMigration,
  exportSqliteSnapshot,
  importSnapshotToPostgres,
  verifyPostgresAgainstSnapshot,
} from "../services/sqlite-migration";

function findPostgresBin(): string | null {
  const candidates = [
    process.env.POSTGRES_BIN,
    "C:\\Program Files\\PostgreSQL\\18\\bin",
    "C:\\Program Files\\PostgreSQL\\17\\bin",
    "C:\\Program Files\\PostgreSQL\\16\\bin",
  ].filter((x): x is string => Boolean(x));
  for (const dir of candidates) {
    if (existsSync(path.join(dir, process.platform === "win32" ? "initdb.exe" : "initdb"))) {
      return dir;
    }
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not allocate local TCP port."));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

const pgBin = findPostgresBin();
const describePg = pgBin ? describe : describe.skip;

describePg("PostgreSQL 18 schema, SQLite-to-PostgreSQL migration, and runtime verification", () => {
  let tempRoot = "";
  let pgDataDir = "";
  let pgPort = 0;
  let pgUrl = "";
  let pgProc: ChildProcess | null = null;

  const execBin = (name: string, args: string[]) => {
    const exe = path.join(pgBin!, process.platform === "win32" ? `${name}.exe` : name);
    const run = spawnSync(exe, args, { encoding: "utf8" });
    if (run.status !== 0) {
      throw new Error(`${name} failed (${run.status}): ${run.stderr || run.stdout}`);
    }
    return run.stdout;
  };

  async function waitForPort(port: number, deadlineMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < deadlineMs) {
      const ok = await new Promise<boolean>(resolve => {
        const socket = net.connect({ host: "127.0.0.1", port }, () => {
          socket.end();
          resolve(true);
        });
        socket.on("error", () => resolve(false));
      });
      if (ok) return;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error(`Timed out waiting for PostgreSQL on port ${port}`);
  }

  beforeAll(async () => {
    tempRoot = mkdtempSync(path.join(os.tmpdir(), "leadengine-pg-int-"));
    pgDataDir = path.join(tempRoot, "pgdata");
    pgPort = await getFreePort();
    execBin("initdb", ["-D", pgDataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C"]);
    const postgresExe = path.join(pgBin!, process.platform === "win32" ? "postgres.exe" : "postgres");
    pgProc = spawn(postgresExe, ["-D", pgDataDir, "-p", String(pgPort), "-h", "127.0.0.1"], {
      stdio: "ignore",
      detached: false,
    });
    await waitForPort(pgPort);
    execBin("createdb", ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "postgres", "leadengine_test"]);
    pgUrl = `postgresql://postgres@127.0.0.1:${pgPort}/leadengine_test`;

    const req = createRequire(import.meta.url);
    const prismaCli = req.resolve("prisma/build/index.js");
    const migrate = spawnSync(
      process.execPath,
      [prismaCli, "migrate", "deploy", "--config", "prisma.postgres.config.ts"],
      {
        env: { ...process.env, DIRECT_DATABASE_URL: pgUrl, DATABASE_URL: pgUrl },
        encoding: "utf8",
      }
    );
    if (migrate.status !== 0) {
      throw new Error(`PostgreSQL migrate deploy failed: ${migrate.stderr || migrate.stdout}`);
    }
    const status = spawnSync(
      process.execPath,
      [prismaCli, "migrate", "status", "--config", "prisma.postgres.config.ts"],
      {
        env: { ...process.env, DIRECT_DATABASE_URL: pgUrl, DATABASE_URL: pgUrl },
        encoding: "utf8",
      }
    );
    if (status.status !== 0) {
      throw new Error(`PostgreSQL migrate status failed: ${status.stderr || status.stdout}`);
    }
  }, 60000);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (pgDataDir && existsSync(pgDataDir)) {
      try {
        const exe = path.join(pgBin!, process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl");
        spawnSync(exe, ["-D", pgDataDir, "stop", "-m", "immediate"], { stdio: "ignore" });
      } catch {
        // Ignore shutdown errors on teardown.
      }
    }
    if (pgProc && !pgProc.killed) {
      try {
        pgProc.kill();
      } catch {
        // Ignore kill error.
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
    if (tempRoot) {
      try {
        rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        // Ignore file lock cleanup issues on Windows.
      }
    }
  }, 30000);

  it("migrates legacy SQLite records losslessly with rollback check, VAULT_KEY preservation, and PostgreSQL runtime queries", async () => {
    const sqlitePath = path.join(tempRoot, "source.db");
    const vaultPath = path.join(tempRoot, "vault.key");
    const vaultKey = Buffer.alloc(32, 42);
    writeFileSync(vaultPath, vaultKey);
    const vaultBase64 = vaultKey.toString("base64");
    vi.stubEnv("VAULT_KEY", vaultBase64);
    vi.stubEnv("APP_MODE", "production");

    const ownerHash = await hashPassword("owner-preservation-pass-123");
    const encryptedToken = seal(JSON.stringify({ access: "acc-1", refresh: "ref-1", expires: 1800000000000 }));
    const payloadJson = JSON.stringify({
      from: "owner@example.org",
      to: "info@legacy.example",
      cc: [],
      bcc: [],
      replyTo: "",
      subject: "Website enquiry",
      text: "Hello",
      html: "<p>Hello</p>",
    });
    const payloadDigest = digest(payloadJson);

    const sqlite = new DatabaseSync(sqlitePath);
    sqlite.exec(readFileSync("prisma/migrations/202612040001_baseline/migration.sql", "utf8"));
    sqlite.exec(readFileSync("prisma/migrations/202612040002_workflows/migration.sql", "utf8"));
    sqlite.exec(readFileSync("prisma/migrations/202612040003_queue_relation/migration.sql", "utf8"));

    sqlite
      .prepare("INSERT INTO Workspace (id, name) VALUES (?, ?)")
      .run("local", "Devnfix");
    sqlite
      .prepare("INSERT INTO User (id, workspaceId, email, name, password, role) VALUES (?, ?, ?, ?, ?, ?)")
      .run("legacy-owner-id", "local", "owner@example.org", "Workspace Owner", ownerHash, "Owner");
    sqlite
      .prepare("INSERT INTO Session (id, userId, expiresAt) VALUES (?, ?, ?)")
      .run("session-digest-1", "legacy-owner-id", "2027-01-01T00:00:00.000Z");
    sqlite
      .prepare(
        "INSERT INTO AppSettings (id, companyName, postalAddress, countries, dailyLimit, notifications, emergencyStop) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run("local", "Devnfix", "100 Main St", "Canada", 10, 1, 0);
    sqlite
      .prepare("INSERT INTO GmailAccount (id, email, token, historyId, syncedAt) VALUES (?, ?, ?, ?, ?)")
      .run("local", "owner@example.org", encryptedToken, "hist-99", "2026-12-04T12:00:00.000Z");
    sqlite
      .prepare(
        "INSERT INTO BusinessLead (id, identity, name, industry, country, city, website, status, archived, createdAt, websiteStatus, score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        "legacy-lead-1",
        "domain:legacy.example",
        "Legacy Studio",
        "Design",
        "Canada",
        "Toronto",
        "https://legacy.example",
        "Contacted",
        0,
        "2026-12-04 17:05:00",
        "Official website",
        60
      );
    sqlite
      .prepare("INSERT INTO Contact (id, leadId, email, type, status, sourceUrl, method) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("legacy-contact-1", "legacy-lead-1", "info@legacy.example", "Business", "Valid", "https://legacy.example", "Manual");
    sqlite
      .prepare("INSERT INTO SuppressionRecord (id, email, reason) VALUES (?, ?, ?)")
      .run("supp-1", "optout@legacy.example", "Unsubscribe");
    sqlite
      .prepare("INSERT INTO Campaign (id, name, status, revision, approvedRevision, approvedBy) VALUES (?, ?, ?, ?, ?, ?)")
      .run("camp-1", "Legacy Campaign", "Active", 2, 2, "legacy-owner-id");
    sqlite
      .prepare("INSERT INTO CampaignLead (campaignId, leadId) VALUES (?, ?)")
      .run("camp-1", "legacy-lead-1");
    sqlite
      .prepare("INSERT INTO EmailDraft (id, leadId, campaignId, input, revision, status, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("draft-1", "legacy-lead-1", "camp-1", "{}", 1, "Sent", "2026-12-04T17:06:00.000Z");
    sqlite
      .prepare("INSERT INTO EmailVersion (id, draftId, revision, payload, digest) VALUES (?, ?, ?, ?, ?)")
      .run("ver-1", "draft-1", 1, payloadJson, payloadDigest);
    sqlite
      .prepare("INSERT INTO Approval (id, versionId, reviewer) VALUES (?, ?, ?)")
      .run("appr-1", "ver-1", "legacy-owner-id");
    sqlite
      .prepare(
        "INSERT INTO SentEmail (id, versionId, leadId, campaignId, recipient, fromEmail, subject, body, rfcMessageId, gmailMessageId, gmailThreadId, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        "sent-1",
        "ver-1",
        "legacy-lead-1",
        "camp-1",
        "info@legacy.example",
        "owner@example.org",
        "Website enquiry",
        "Hello",
        "<msg-1@devnfix.local>",
        "gm-1",
        "gt-1",
        "Sent"
      );
    sqlite
      .prepare("INSERT INTO OutreachRecipient (email, sentId) VALUES (?, ?)")
      .run("info@legacy.example", "sent-1");
    sqlite
      .prepare(
        "INSERT INTO SendJob (id, campaignId, draftId, revision, digest, campaignRevision, status, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run("job-1", "camp-1", "draft-1", 1, payloadDigest, 2, "Sent", "2026-12-04T17:06:00.000Z");
    sqlite
      .prepare("INSERT INTO Deal (id, leadId, title, stage, value, currency, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("deal-1", "legacy-lead-1", "Site Redesign", "Won", 2500.5, "USD", "2026-12-04T17:07:00.000Z");
    sqlite.close();

    const snapshot = exportSqliteSnapshot(sqlitePath, { vaultKeyFile: vaultPath });

    // 1. Dry run validates target emptiness + transactional rollback test.
    const dryReport = await dryRunPostgresMigration(snapshot, pgUrl, {
      vaultKeyFile: vaultPath,
      vaultKeyEnv: vaultBase64,
    });
    expect(dryReport.targetEmpty).toBe(true);
    expect(dryReport.vaultKeyMatched).toBe(true);
    expect(dryReport.transactionalCheckPassed).toBe(true);

    // 2. Simulated mid-import failure rolls back completely.
    await expect(
      importSnapshotToPostgres(snapshot, pgUrl, {
        confirmEmptyTarget: true,
        vaultKeyFile: vaultPath,
        vaultKeyEnv: vaultBase64,
        simulateFailureAfterInsert: true,
      })
    ).rejects.toThrow(/rolling back/);
    const afterRollback = await dryRunPostgresMigration(snapshot, pgUrl, {
      vaultKeyFile: vaultPath,
      vaultKeyEnv: vaultBase64,
      testTransactionRollback: false,
    });
    expect(afterRollback.targetEmpty).toBe(true);

    // 3. Explicit empty-target import commits and passes full value verification.
    const imported = await importSnapshotToPostgres(snapshot, pgUrl, {
      confirmEmptyTarget: true,
      vaultKeyFile: vaultPath,
      vaultKeyEnv: vaultBase64,
    });
    expect(imported.verified).toBe(true);
    expect(imported.counts.User).toBe(1);
    expect(imported.counts.SentEmail).toBe(1);

    // 4. Subsequent import against non-empty target is refused.
    await expect(
      importSnapshotToPostgres(snapshot, pgUrl, { confirmEmptyTarget: true })
    ).rejects.toThrow(/not empty/);

    // 5. Verify full PostgreSQL value preservation, password auth, VAULT_KEY decryption, and case-insensitive search.
    await verifyPostgresAgainstSnapshot(snapshot, pgUrl);

    vi.stubEnv("DATABASE_URL", pgUrl);
    const pgClient = connectDatabase(pgUrl);
    try {
      const owner = await pgClient.user.findUniqueOrThrow({ where: { id: "legacy-owner-id" } });
      expect(owner.role).toBe("Owner");
      expect(await matches("owner-preservation-pass-123", owner.password)).toBe(true);

      const gmail = await pgClient.gmailAccount.findUniqueOrThrow({ where: { id: "local" } });
      expect(JSON.parse(open(gmail.token))).toMatchObject({ access: "acc-1", refresh: "ref-1" });

      const leads = await pgClient.businessLead.findMany({
        where: {
          name: { contains: "legacy", mode: "insensitive" } as unknown as { contains: string },
        },
      });
      expect(leads).toHaveLength(1);
      expect(leads[0].id).toBe("legacy-lead-1");

      // Execute worker pass once against PostgreSQL via tsx subprocess.
      const task = await pgClient.backgroundTask.create({
        data: { kind: "queue", payload: "{}", dedupeKey: "pg-test-queue" },
      });
      const req = createRequire(import.meta.url);
      const tsxCli = req.resolve("tsx/cli");
      const worker = spawnSync(process.execPath, [tsxCli, "scripts/worker.ts", "--once"], {
        env: {
          ...process.env,
          DATABASE_URL: pgUrl,
          APP_MODE: "demo",
          EMAIL_SENDING_ENABLED: "false",
          VAULT_KEY: vaultBase64,
        },
        encoding: "utf8",
      });
      expect(worker.status, worker.stderr || worker.stdout).toBe(0);
      const finishedTask = await pgClient.backgroundTask.findUniqueOrThrow({ where: { id: task.id } });
      expect(finishedTask.status).toBe("Completed");
      expect(finishedTask.dedupeKey).toBeNull();
    } finally {
      await pgClient.$disconnect();
    }
  }, 60000);
});
