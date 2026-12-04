import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient as PostgresClient } from "../prisma/generated/postgresql";

type FieldType = "string" | "string?" | "int" | "int?" | "float" | "bool" | "date" | "date?";

interface TableSpec {
  name: string;
  delegate: string;
  pk: readonly string[];
  optionalInLegacySqlite?: boolean;
  columns: Readonly<Record<string, FieldType>>;
}

export const MIGRATION_TABLES: readonly TableSpec[] = [
  {
    name: "Workspace",
    delegate: "workspace",
    pk: ["id"],
    columns: { id: "string", name: "string" },
  },
  {
    name: "User",
    delegate: "user",
    pk: ["id"],
    columns: { id: "string", workspaceId: "string", email: "string", name: "string", password: "string", role: "string" },
  },
  {
    name: "Session",
    delegate: "session",
    pk: ["id"],
    columns: { id: "string", userId: "string", expiresAt: "date" },
  },
  {
    name: "BusinessLead",
    delegate: "businessLead",
    pk: ["id"],
    columns: {
      id: "string",
      identity: "string",
      name: "string",
      industry: "string",
      country: "string",
      city: "string",
      website: "string",
      notes: "string",
      status: "string",
      archived: "bool",
      createdAt: "date",
      websiteStatus: "string",
      score: "int",
    },
  },
  {
    name: "Contact",
    delegate: "contact",
    pk: ["id"],
    columns: {
      id: "string",
      leadId: "string",
      email: "string",
      type: "string",
      status: "string",
      sourceUrl: "string",
      method: "string",
      provider: "string",
      verifiedAt: "date?",
      createdAt: "date",
    },
  },
  {
    name: "LeadSource",
    delegate: "leadSource",
    pk: ["id"],
    columns: { id: "string", leadId: "string", method: "string", url: "string", createdAt: "date" },
  },
  {
    name: "EnrichmentRecord",
    delegate: "enrichmentRecord",
    pk: ["id"],
    columns: { id: "string", contactId: "string", result: "string", provider: "string", detail: "string", createdAt: "date" },
  },
  {
    name: "WebsiteAudit",
    delegate: "websiteAudit",
    pk: ["id"],
    columns: { id: "string", leadId: "string", result: "string", createdAt: "date" },
  },
  {
    name: "Niche",
    delegate: "niche",
    pk: ["id"],
    columns: { id: "string", name: "string", country: "string", createdAt: "date" },
  },
  {
    name: "Campaign",
    delegate: "campaign",
    pk: ["id"],
    columns: {
      id: "string",
      name: "string",
      industry: "string",
      country: "string",
      city: "string",
      notes: "string",
      target: "int",
      templateId: "string?",
      portfolioIds: "string",
      status: "string",
      revision: "int",
      approvedRevision: "int?",
      approvedBy: "string?",
      approvedAt: "date?",
      createdAt: "date",
    },
  },
  {
    name: "CampaignLead",
    delegate: "campaignLead",
    pk: ["campaignId", "leadId"],
    columns: { campaignId: "string", leadId: "string", createdAt: "date" },
  },
  {
    name: "PortfolioProject",
    delegate: "portfolioProject",
    pk: ["id"],
    columns: {
      id: "string",
      name: "string",
      url: "string",
      industry: "string",
      description: "string",
      technologies: "string",
      thumbnail: "string",
      services: "string",
      tags: "string",
      active: "bool",
      createdAt: "date",
    },
  },
  {
    name: "GmailAccount",
    delegate: "gmailAccount",
    pk: ["id"],
    columns: { id: "string", email: "string", token: "string", historyId: "string?", syncedAt: "date?" },
  },
  {
    name: "Conversation",
    delegate: "conversation",
    pk: ["id"],
    columns: { id: "string", threadId: "string", leadId: "string?", campaignId: "string?", status: "string", subject: "string", createdAt: "date" },
  },
  {
    name: "EmailMessage",
    delegate: "emailMessage",
    pk: ["id"],
    columns: {
      id: "string",
      conversationId: "string",
      sender: "string",
      recipient: "string",
      subject: "string",
      body: "string",
      original: "string",
      attachments: "string",
      receivedAt: "date",
    },
  },
  {
    name: "SuppressionRecord",
    delegate: "suppressionRecord",
    pk: ["id"],
    columns: { id: "string", email: "string", reason: "string", createdAt: "date" },
  },
  {
    name: "ConsentRecord",
    delegate: "consentRecord",
    pk: ["id"],
    columns: { id: "string", leadId: "string", email: "string", country: "string", basis: "string", evidence: "string", createdAt: "date" },
  },
  {
    name: "Notification",
    delegate: "notification",
    pk: ["id"],
    columns: { id: "string", title: "string", body: "string", read: "bool", createdAt: "date" },
  },
  {
    name: "FollowUp",
    delegate: "followUp",
    pk: ["id"],
    columns: { id: "string", leadId: "string", dueAt: "date", note: "string", completed: "bool", createdAt: "date" },
  },
  {
    name: "AuditLog",
    delegate: "auditLog",
    pk: ["id"],
    columns: { id: "string", action: "string", entityId: "string", detail: "string", createdAt: "date" },
  },
  {
    name: "AppSettings",
    delegate: "appSettings",
    pk: ["id"],
    columns: {
      id: "string",
      companyName: "string",
      postalAddress: "string",
      signature: "string",
      countries: "string",
      website: "string",
      defaultPortfolio: "string",
      dailyLimit: "int",
      notifications: "bool",
      emergencyStop: "bool",
    },
  },
  {
    name: "EmailTemplate",
    delegate: "emailTemplate",
    pk: ["id"],
    columns: { id: "string", name: "string", industry: "string", subject: "string", body: "string", createdAt: "date", updatedAt: "date" },
  },
  {
    name: "EmailDraft",
    delegate: "emailDraft",
    pk: ["id"],
    columns: { id: "string", leadId: "string", campaignId: "string?", input: "string", revision: "int", status: "string", createdAt: "date", updatedAt: "date" },
  },
  {
    name: "EmailVersion",
    delegate: "emailVersion",
    pk: ["id"],
    columns: { id: "string", draftId: "string", revision: "int", payload: "string", digest: "string", createdAt: "date" },
  },
  {
    name: "Approval",
    delegate: "approval",
    pk: ["id"],
    columns: { id: "string", versionId: "string", reviewer: "string", createdAt: "date" },
  },
  {
    name: "SentEmail",
    delegate: "sentEmail",
    pk: ["id"],
    columns: {
      id: "string",
      versionId: "string",
      leadId: "string",
      campaignId: "string?",
      recipient: "string",
      fromEmail: "string",
      subject: "string",
      body: "string",
      rfcMessageId: "string",
      gmailMessageId: "string?",
      gmailThreadId: "string?",
      status: "string",
      sentAt: "date",
      detail: "string",
    },
  },
  {
    name: "OutreachRecipient",
    delegate: "outreachRecipient",
    pk: ["email"],
    columns: { email: "string", sentId: "string" },
  },
  {
    name: "SendJob",
    delegate: "sendJob",
    pk: ["id"],
    columns: {
      id: "string",
      campaignId: "string",
      draftId: "string",
      revision: "int",
      digest: "string",
      campaignRevision: "int",
      status: "string",
      attempts: "int",
      detail: "string",
      nextAttemptAt: "date",
      createdAt: "date",
      updatedAt: "date",
    },
  },
  {
    name: "Meeting",
    delegate: "meeting",
    pk: ["id"],
    columns: {
      id: "string",
      leadId: "string",
      title: "string",
      startsAt: "date",
      duration: "int",
      url: "string",
      notes: "string",
      status: "string",
      createdAt: "date",
    },
  },
  {
    name: "Deal",
    delegate: "deal",
    pk: ["id"],
    columns: {
      id: "string",
      leadId: "string",
      title: "string",
      stage: "string",
      value: "float",
      currency: "string",
      notes: "string",
      createdAt: "date",
      updatedAt: "date",
    },
  },
  {
    name: "ExecutionLease",
    delegate: "executionLease",
    pk: ["id"],
    optionalInLegacySqlite: true,
    columns: { id: "string", owner: "string", expiresAt: "date" },
  },
  {
    name: "RateLimitBucket",
    delegate: "rateLimitBucket",
    pk: ["id"],
    optionalInLegacySqlite: true,
    columns: { id: "string", count: "int", resetsAt: "date" },
  },
  {
    name: "BackgroundTask",
    delegate: "backgroundTask",
    pk: ["id"],
    optionalInLegacySqlite: true,
    columns: {
      id: "string",
      kind: "string",
      payload: "string",
      status: "string",
      dedupeKey: "string?",
      result: "string",
      error: "string",
      createdAt: "date",
      updatedAt: "date",
    },
  },
] as const;

export type NormalizedRow = Record<string, string | number | boolean | null>;

export interface MigrationSnapshot {
  version: 1;
  exportedAt: string;
  sourceSchemaMigrations: string[];
  vaultFingerprint: string | null;
  counts: Record<string, number>;
  tableDigests: Record<string, string>;
  snapshotDigest: string;
  tables: Record<string, NormalizedRow[]>;
}

const sha256 = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

export function resolveSqliteFilePath(input: string): string {
  return input.startsWith("file:") ? input.slice(5) : input;
}

export function normalizeDateValue(value: unknown, nullable: boolean, context: string): string | null {
  if (value === null || value === undefined) {
    if (nullable) return null;
    throw new Error(`Missing required date in ${context}`);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error(`Invalid Date in ${context}`);
    return value.toISOString();
  }
  if (typeof value === "number" || typeof value === "bigint") {
    const ms = Number(value);
    const parsed = new Date(ms);
    if (!Number.isFinite(ms) || Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid numeric date in ${context}`);
    }
    return parsed.toISOString();
  }
  if (typeof value === "string") {
    let parsed: Date;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) {
      parsed = new Date(value.replace(" ", "T") + "Z");
    } else if (/^-?\d+$/.test(value)) {
      parsed = new Date(Number(value));
    } else {
      parsed = new Date(value);
    }
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid date string in ${context}`);
    }
    return parsed.toISOString();
  }
  throw new Error(`Unsupported date type in ${context}`);
}

function normalizeField(value: unknown, type: FieldType, context: string): string | number | boolean | null {
  switch (type) {
    case "string?":
      if (value === null || value === undefined) return null;
      return normalizeField(value, "string", context);
    case "string": {
      if (typeof value !== "string") throw new Error(`Expected string in ${context}`);
      if (value.includes("\u0000")) throw new Error(`NUL byte unsupported by PostgreSQL TEXT in ${context}`);
      return value;
    }
    case "int?":
      if (value === null || value === undefined) return null;
      return normalizeField(value, "int", context);
    case "int": {
      const n = typeof value === "bigint" ? Number(value) : value;
      if (typeof n !== "number" || !Number.isSafeInteger(n)) {
        throw new Error(`Expected safe integer in ${context}`);
      }
      return n;
    }
    case "float": {
      const n = typeof value === "bigint" ? Number(value) : value;
      if (typeof n !== "number" || !Number.isFinite(n)) {
        throw new Error(`Expected finite number in ${context}`);
      }
      return n;
    }
    case "bool": {
      if (value === true || value === 1 || value === 1n) return true;
      if (value === false || value === 0 || value === 0n) return false;
      throw new Error(`Expected boolean in ${context}`);
    }
    case "date":
      return normalizeDateValue(value, false, context);
    case "date?":
      return normalizeDateValue(value, true, context);
  }
}

function sortAndNormalizeRows(spec: TableSpec, rawRows: Record<string, unknown>[]): NormalizedRow[] {
  const columns = Object.keys(spec.columns);
  const rows = rawRows.map((row, index) => {
    const out: NormalizedRow = {};
    for (const col of columns) {
      out[col] = normalizeField(row[col], spec.columns[col], `${spec.name}[${index}].${col}`);
    }
    return out;
  });
  rows.sort((a, b) => {
    for (const key of spec.pk) {
      const left = String(a[key] ?? "");
      const right = String(b[key] ?? "");
      if (left < right) return -1;
      if (left > right) return 1;
    }
    return 0;
  });
  return rows;
}

export function computeIntegrity(tables: Record<string, NormalizedRow[]>) {
  const counts: Record<string, number> = {};
  const tableDigests: Record<string, string> = {};
  for (const spec of MIGRATION_TABLES) {
    const rows = tables[spec.name] ?? [];
    const columns = Object.keys(spec.columns);
    counts[spec.name] = rows.length;
    const canonical = rows.map(row => columns.map(col => row[col]));
    tableDigests[spec.name] = sha256(JSON.stringify(canonical));
  }
  const snapshotDigest = sha256(
    JSON.stringify(MIGRATION_TABLES.map(spec => [spec.name, counts[spec.name], tableDigests[spec.name]]))
  );
  return { counts, tableDigests, snapshotDigest };
}

export function vaultKeyFingerprintFromFile(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  const bytes = readFileSync(filePath);
  if (bytes.length !== 32) throw new Error(`Vault key file ${filePath} must be exactly 32 bytes.`);
  return sha256(bytes);
}

export function vaultKeyFingerprintFromEnv(value = process.env.VAULT_KEY): string | null {
  if (!value) return null;
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32) throw new Error("VAULT_KEY must encode exactly 32 bytes.");
  return sha256(bytes);
}

export function exportSqliteSnapshot(
  sqlitePathOrUrl: string,
  options: { vaultKeyFile?: string } = {}
): MigrationSnapshot {
  const filePath = resolveSqliteFilePath(sqlitePathOrUrl);
  if (!existsSync(filePath)) {
    throw new Error(`SQLite database not found at ${filePath}`);
  }
  const sqlite = new DatabaseSync(filePath, { readOnly: true });
  try {
    const existingTables = new Set(
      (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
        row => row.name
      )
    );
    const sourceSchemaMigrations = existingTables.has("_prisma_migrations")
      ? (
          sqlite
            .prepare("SELECT migration_name FROM _prisma_migrations ORDER BY started_at ASC, migration_name ASC")
            .all() as { migration_name: string }[]
        ).map(row => row.migration_name)
      : [];

    const tables: Record<string, NormalizedRow[]> = {};
    for (const spec of MIGRATION_TABLES) {
      if (!existingTables.has(spec.name)) {
        if (spec.optionalInLegacySqlite) {
          tables[spec.name] = [];
          continue;
        }
        throw new Error(`SQLite source is missing required table "${spec.name}".`);
      }
      const columnsSql = Object.keys(spec.columns)
        .map(col => `"${col}"`)
        .join(", ");
      const rawRows = sqlite.prepare(`SELECT ${columnsSql} FROM "${spec.name}"`).all() as Record<string, unknown>[];
      tables[spec.name] = sortAndNormalizeRows(spec, rawRows);
    }

    const integrity = computeIntegrity(tables);
    validateSnapshotIntegrity({
      version: 1,
      exportedAt: new Date().toISOString(),
      sourceSchemaMigrations,
      vaultFingerprint: options.vaultKeyFile ? vaultKeyFingerprintFromFile(options.vaultKeyFile) : null,
      ...integrity,
      tables,
    });

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      sourceSchemaMigrations,
      vaultFingerprint: options.vaultKeyFile ? vaultKeyFingerprintFromFile(options.vaultKeyFile) : null,
      ...integrity,
      tables,
    };
  } finally {
    sqlite.close();
  }
}

export function validateSnapshotIntegrity(snapshot: MigrationSnapshot) {
  if (snapshot.version !== 1) throw new Error("Unsupported snapshot version.");
  const expected = computeIntegrity(snapshot.tables);
  for (const spec of MIGRATION_TABLES) {
    if (snapshot.counts[spec.name] !== expected.counts[spec.name]) {
      throw new Error(`Snapshot count mismatch for table ${spec.name}.`);
    }
    if (snapshot.tableDigests[spec.name] !== expected.tableDigests[spec.name]) {
      throw new Error(`Snapshot checksum mismatch for table ${spec.name}.`);
    }
  }
  if (snapshot.snapshotDigest !== expected.snapshotDigest) {
    throw new Error("Overall snapshot integrity digest mismatch.");
  }

  // Referential integrity checks before touching PostgreSQL.
  const keySet = (table: string, col = "id") =>
    new Set((snapshot.tables[table] ?? []).map(row => String(row[col])));

  const workspaces = keySet("Workspace");
  const users = keySet("User");
  const leads = keySet("BusinessLead");
  const contacts = keySet("Contact");
  const campaigns = keySet("Campaign");
  const conversations = keySet("Conversation");
  const drafts = keySet("EmailDraft");
  const versions = keySet("EmailVersion");
  const sentEmails = keySet("SentEmail");

  const assertRef = (table: string, field: string, valid: Set<string>, nullable = false) => {
    for (const row of snapshot.tables[table] ?? []) {
      const value = row[field];
      if (value === null || value === undefined) {
        if (!nullable) throw new Error(`Missing required foreign key ${table}.${field}`);
        continue;
      }
      if (!valid.has(String(value))) {
        throw new Error(`Orphan foreign key in ${table}.${field}: ${String(value)}`);
      }
    }
  };

  assertRef("User", "workspaceId", workspaces);
  assertRef("Session", "userId", users);
  assertRef("Contact", "leadId", leads);
  assertRef("LeadSource", "leadId", leads);
  assertRef("EnrichmentRecord", "contactId", contacts);
  assertRef("WebsiteAudit", "leadId", leads);
  assertRef("CampaignLead", "campaignId", campaigns);
  assertRef("CampaignLead", "leadId", leads);
  assertRef("Conversation", "leadId", leads, true);
  assertRef("Conversation", "campaignId", campaigns, true);
  assertRef("EmailMessage", "conversationId", conversations);
  assertRef("ConsentRecord", "leadId", leads);
  assertRef("FollowUp", "leadId", leads);
  assertRef("EmailDraft", "leadId", leads);
  assertRef("EmailDraft", "campaignId", campaigns, true);
  assertRef("EmailVersion", "draftId", drafts);
  assertRef("Approval", "versionId", versions);
  assertRef("SentEmail", "versionId", versions);
  assertRef("SentEmail", "leadId", leads);
  assertRef("SentEmail", "campaignId", campaigns, true);
  assertRef("OutreachRecipient", "sentId", sentEmails);
  assertRef("SendJob", "campaignId", campaigns);
  assertRef("SendJob", "draftId", drafts);
  assertRef("Meeting", "leadId", leads);
  assertRef("Deal", "leadId", leads);

  const userRows = snapshot.tables.User ?? [];
  if (userRows.length > 0 && !userRows.some(row => row.role === "Owner")) {
    throw new Error("Source contains users but no Owner role account.");
  }
}

export async function withPostgresClient<T>(
  postgresUrl: string,
  work: (pg: PostgresClient, pool: Pool) => Promise<T>
): Promise<T> {
  if (!/^postgres(?:ql)?:\/\//.test(postgresUrl)) {
    throw new Error("Target URL must be a PostgreSQL connection string.");
  }
  const pool = new Pool({ connectionString: postgresUrl, max: 2, connectionTimeoutMillis: 15000 });
  const pg = new PostgresClient({ adapter: new PrismaPg(pool, { disposeExternalPool: true }) });
  try {
    return await work(pg, pool);
  } finally {
    await pg.$disconnect();
  }
}

type PgDelegate = {
  count: () => Promise<number>;
  findMany: () => Promise<Record<string, unknown>[]>;
  createMany: (args: { data: Record<string, unknown>[] }) => Promise<{ count: number }>;
};

function delegateOf(client: unknown, name: string): PgDelegate {
  return (client as Record<string, PgDelegate>)[name];
}

async function assertPostgresMigrated(pool: Pool) {
  const { rows } = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
  );
  const present = new Set(rows.map(r => r.table_name));
  if (!present.has("_prisma_migrations")) {
    throw new Error("Target PostgreSQL has no _prisma_migrations table. Run npm run db:migrate:postgres first.");
  }
  for (const spec of MIGRATION_TABLES) {
    if (!present.has(spec.name)) {
      throw new Error(`Target PostgreSQL is missing table "${spec.name}". Run npm run db:migrate:postgres first.`);
    }
  }
  const migrations = await pool.query<{ migration_name: string; finished_at: Date | null }>(
    `SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY started_at ASC`
  );
  if (!migrations.rows.length || migrations.rows.some(r => !r.finished_at)) {
    throw new Error("Target PostgreSQL migrations are missing or incomplete.");
  }
}

function toPrismaRow(spec: TableSpec, row: NormalizedRow): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [col, type] of Object.entries(spec.columns)) {
    const val = row[col];
    if ((type === "date" || type === "date?") && typeof val === "string") {
      out[col] = new Date(val);
    } else {
      out[col] = val;
    }
  }
  return out;
}

class SimulatedRollbackError extends Error {}

export interface DryRunReport {
  snapshotDigest: string;
  totalRows: number;
  counts: Record<string, number>;
  targetEmpty: boolean;
  nonEmptyTables: Record<string, number>;
  vaultKeyChecked: boolean;
  vaultKeyMatched: boolean | null;
  transactionalCheckPassed: boolean;
}

export async function dryRunPostgresMigration(
  snapshot: MigrationSnapshot,
  postgresUrl: string,
  options: { vaultKeyFile?: string; vaultKeyEnv?: string; testTransactionRollback?: boolean } = {}
): Promise<DryRunReport> {
  validateSnapshotIntegrity(snapshot);
  const envFingerprint = vaultKeyFingerprintFromEnv(options.vaultKeyEnv);
  const expectedFingerprint =
    snapshot.vaultFingerprint ?? (options.vaultKeyFile ? vaultKeyFingerprintFromFile(options.vaultKeyFile) : null);
  const vaultKeyChecked = Boolean(expectedFingerprint && envFingerprint);
  const vaultKeyMatched = vaultKeyChecked ? expectedFingerprint === envFingerprint : null;
  if (vaultKeyChecked && !vaultKeyMatched) {
    throw new Error("VAULT_KEY does not match the source workspace vault key fingerprint.");
  }

  return withPostgresClient(postgresUrl, async (pg, pool) => {
    await assertPostgresMigrated(pool);
    const nonEmptyTables: Record<string, number> = {};
    for (const spec of MIGRATION_TABLES) {
      const count = await delegateOf(pg, spec.delegate).count();
      if (count > 0) nonEmptyTables[spec.name] = count;
    }
    const targetEmpty = Object.keys(nonEmptyTables).length === 0;
    let transactionalCheckPassed = false;

    if (targetEmpty && options.testTransactionRollback !== false) {
      try {
        await pg.$transaction(
          async tx => {
            await insertSnapshotIntoTx(tx, snapshot);
            throw new SimulatedRollbackError("Dry-run transaction rollback.");
          },
          { timeout: 120000 }
        );
      } catch (error) {
        if (!(error instanceof SimulatedRollbackError)) throw error;
        transactionalCheckPassed = true;
      }
      for (const spec of MIGRATION_TABLES) {
        const count = await delegateOf(pg, spec.delegate).count();
        if (count !== 0) {
          throw new Error(`Dry-run rollback verification failed: ${spec.name} still has ${count} rows.`);
        }
      }
    }

    const totalRows = Object.values(snapshot.counts).reduce((sum, n) => sum + n, 0);
    return {
      snapshotDigest: snapshot.snapshotDigest,
      totalRows,
      counts: snapshot.counts,
      targetEmpty,
      nonEmptyTables,
      vaultKeyChecked,
      vaultKeyMatched,
      transactionalCheckPassed,
    };
  });
}

async function insertSnapshotIntoTx(tx: unknown, snapshot: MigrationSnapshot) {
  for (const spec of MIGRATION_TABLES) {
    const existing = await delegateOf(tx, spec.delegate).count();
    if (existing !== 0) {
      throw new Error(`Target PostgreSQL table "${spec.name}" is not empty (${existing} rows). Refusing import.`);
    }
  }
  const chunkSize = 500;
  for (const spec of MIGRATION_TABLES) {
    const rows = snapshot.tables[spec.name] ?? [];
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize).map(row => toPrismaRow(spec, row));
      await delegateOf(tx, spec.delegate).createMany({ data: chunk });
    }
  }
}

export async function verifyPostgresAgainstSnapshot(snapshot: MigrationSnapshot, postgresUrl: string) {
  validateSnapshotIntegrity(snapshot);
  return withPostgresClient(postgresUrl, async (pg, pool) => {
    await assertPostgresMigrated(pool);
    const targetTables: Record<string, NormalizedRow[]> = {};
    for (const spec of MIGRATION_TABLES) {
      const raw = await delegateOf(pg, spec.delegate).findMany();
      targetTables[spec.name] = sortAndNormalizeRows(spec, raw);
    }
    const targetIntegrity = computeIntegrity(targetTables);
    const mismatches: string[] = [];
    for (const spec of MIGRATION_TABLES) {
      if (targetIntegrity.counts[spec.name] !== snapshot.counts[spec.name]) {
        mismatches.push(
          `${spec.name} count mismatch (expected ${snapshot.counts[spec.name]}, got ${targetIntegrity.counts[spec.name]})`
        );
      } else if (targetIntegrity.tableDigests[spec.name] !== snapshot.tableDigests[spec.name]) {
        mismatches.push(`${spec.name} value digest mismatch`);
      }
    }
    if (targetIntegrity.snapshotDigest !== snapshot.snapshotDigest) {
      mismatches.push("Overall snapshot digest mismatch");
    }
    if (mismatches.length) {
      throw new Error(`PostgreSQL verification failed: ${mismatches.join("; ")}`);
    }
    return {
      verified: true,
      snapshotDigest: targetIntegrity.snapshotDigest,
      counts: targetIntegrity.counts,
    };
  });
}

export async function importSnapshotToPostgres(
  snapshot: MigrationSnapshot,
  postgresUrl: string,
  options: {
    confirmEmptyTarget: boolean;
    vaultKeyFile?: string;
    vaultKeyEnv?: string;
    simulateFailureAfterInsert?: boolean;
  }
) {
  if (!options.confirmEmptyTarget) {
    throw new Error("Explicit --confirm-empty-target flag is required to import into PostgreSQL.");
  }
  validateSnapshotIntegrity(snapshot);
  const envFingerprint = vaultKeyFingerprintFromEnv(options.vaultKeyEnv);
  const expectedFingerprint =
    snapshot.vaultFingerprint ?? (options.vaultKeyFile ? vaultKeyFingerprintFromFile(options.vaultKeyFile) : null);
  if (expectedFingerprint && envFingerprint && expectedFingerprint !== envFingerprint) {
    throw new Error("VAULT_KEY does not match the source workspace vault key fingerprint.");
  }

  await withPostgresClient(postgresUrl, async (pg, pool) => {
    await assertPostgresMigrated(pool);
    await pg.$transaction(
      async tx => {
        await insertSnapshotIntoTx(tx, snapshot);
        if (options.simulateFailureAfterInsert) {
          throw new Error("Simulated mid-import failure; rolling back PostgreSQL transaction.");
        }
      },
      { timeout: 120000 }
    );
  });

  return verifyPostgresAgainstSnapshot(snapshot, postgresUrl);
}
