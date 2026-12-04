import { randomBytes, createCipheriv, createDecipheriv, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

function key() {
  if (process.env.VAULT_KEY) {
    const value = Buffer.from(process.env.VAULT_KEY, "base64");
    if (value.length !== 32) throw new Error("VAULT_KEY must encode 32 bytes.");
    return value;
  }
  if (process.env.APP_MODE === "production" || process.env.VERCEL === "1") {
    throw new Error("VAULT_KEY is required in production. Preserve the existing workspace key.");
  }
  mkdirSync("data", { recursive: true });
  const file = "data/vault.key";
  try {
    writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const bytes = readFileSync(file);
  if (bytes.length !== 32) throw new Error("Workspace encryption key unavailable.");
  return bytes;
}

export function seal(value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString("base64")).join(".");
}

export function open(value: string) {
  const [iv, tag, data] = value.split(".").map(s => Buffer.from(s, "base64"));
  const cipher = createDecipheriv("aes-256-gcm", key(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}

export const signText = (value: string) => createHmac("sha256", key()).update(value).digest("base64url");
