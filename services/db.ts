import { PrismaClient } from "@prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";
import { PrismaClient as PostgresClient } from "../prisma/generated/postgresql";
import { mkdirSync } from "node:fs";

const globalDb = globalThis as typeof globalThis & { leadDb?: PrismaClient };

export function databaseUrl() {
  return process.env.DATABASE_URL || "file:./data/leadengine.db";
}

export function isPostgresUrl(url = databaseUrl()) {
  return /^postgres(?:ql)?:\/\//.test(url);
}

export function containsInsensitive(value: string) {
  return isPostgresUrl()
    ? ({ contains: value, mode: "insensitive" } as unknown as { contains: string })
    : { contains: value };
}

export function connectDatabase(url = databaseUrl()): PrismaClient {
  if (isPostgresUrl(url)) {
    const maximum = Number(process.env.DATABASE_POOL_MAX || 2);
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 20) {
      throw Error("DATABASE_POOL_MAX must be between 1 and 20.");
    }
    const pool = new Pool({
      connectionString: url,
      max: maximum,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
    });
    pool.on("error", () => {
      // Prevent unhandled idle-client error events in serverless and worker processes.
    });
    if (process.env.VERCEL === "1") attachDatabasePool(pool);
    // Both clients are generated from identical canonical models; only SQL dialect differs.
    return new PostgresClient({ adapter: new PrismaPg(pool, { disposeExternalPool: true }) }) as unknown as PrismaClient;
  }
  if (process.env.VERCEL === "1") {
    throw Error("Vercel requires a PostgreSQL DATABASE_URL. Local SQLite is disabled.");
  }
  if (!url.startsWith("file:")) {
    throw Error("Use a SQLite file URL locally or a PostgreSQL URL.");
  }
  mkdirSync("data", { recursive: true });
  return new PrismaClient({ adapter: new PrismaLibSql({ url }) });
}

export function getDb(): PrismaClient {
  return (globalDb.leadDb ??= connectDatabase());
}

export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (prop === "then") return undefined;
    const client = getDb();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
