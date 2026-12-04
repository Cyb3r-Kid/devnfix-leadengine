import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync, copyFileSync } from "node:fs";
import path from "node:path";
import "dotenv/config";

export function backup() {
  if (process.env.VERCEL === "1") throw Error("Local filesystem backups are disabled on Vercel.");
  const uri = process.env.DATABASE_URL || "file:./data/leadengine.db";
  if (!uri.startsWith("file:")) throw Error("A local SQLite database is required.");
  const file = path.resolve(uri.slice(5));
  if (!existsSync(file)) throw Error("Database is missing.");
  const dir = path.resolve("backups", new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.prepare("VACUUM INTO ?").run(path.join(dir, "leadengine.db"));
  } finally {
    db.close();
  }
  if (existsSync("data/vault.key")) copyFileSync("data/vault.key", path.join(dir, "vault.key"));
  return dir;
}

if (process.argv[1] && path.basename(process.argv[1]) === "backup.mjs") console.log(backup());
