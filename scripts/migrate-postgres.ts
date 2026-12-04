import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  dryRunPostgresMigration,
  exportSqliteSnapshot,
  importSnapshotToPostgres,
  validateSnapshotIntegrity,
  vaultKeyFingerprintFromEnv,
  vaultKeyFingerprintFromFile,
  verifyPostgresAgainstSnapshot,
  type MigrationSnapshot,
} from "../services/sqlite-migration";

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) return undefined;
  return process.argv[index + 1];
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function loadSnapshot(): MigrationSnapshot {
  const snapshotPath = arg("--snapshot");
  if (snapshotPath) {
    const parsed = JSON.parse(readFileSync(snapshotPath, "utf8")) as MigrationSnapshot;
    validateSnapshotIntegrity(parsed);
    return parsed;
  }
  const source = arg("--source");
  if (!source) {
    throw new Error("Provide --source <sqlite-path> or --snapshot <json-path>.");
  }
  return exportSqliteSnapshot(source, { vaultKeyFile: arg("--vault-file") });
}

function targetUrl(): string {
  const target = arg("--target") || process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!/^postgres(?:ql)?:\/\//.test(target)) {
    throw new Error("Provide a PostgreSQL --target URL or set DIRECT_DATABASE_URL / DATABASE_URL.");
  }
  return target;
}

async function main() {
  const command = process.argv[2];
  if (!command || !["export", "dry-run", "import", "verify"].includes(command)) {
    throw new Error(
      "Usage: tsx scripts/migrate-postgres.ts <export|dry-run|import|verify> [--source path | --snapshot path] [--target postgres-url] [--out path] [--vault-file path] [--confirm-empty-target]"
    );
  }

  if (command === "export") {
    const source = arg("--source");
    const out = arg("--out");
    if (!source || !out) {
      throw new Error("export requires --source <sqlite-path> and --out <snapshot-json-path>.");
    }
    const snapshot = exportSqliteSnapshot(source, { vaultKeyFile: arg("--vault-file") });
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify(snapshot, null, 2), { encoding: "utf8", mode: 0o600 });
    console.log(
      JSON.stringify(
        {
          exported: true,
          out,
          snapshotDigest: snapshot.snapshotDigest,
          vaultFingerprint: snapshot.vaultFingerprint,
          sourceSchemaMigrations: snapshot.sourceSchemaMigrations,
          counts: snapshot.counts,
        },
        null,
        2
      )
    );
    return;
  }

  const snapshot = loadSnapshot();
  const target = targetUrl();
  const vaultKeyFile = arg("--vault-file");

  if (command === "dry-run") {
    const report = await dryRunPostgresMigration(snapshot, target, {
      vaultKeyFile,
      vaultKeyEnv: process.env.VAULT_KEY,
      testTransactionRollback: !hasFlag("--skip-tx-test"),
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (command === "import") {
    const report = await importSnapshotToPostgres(snapshot, target, {
      confirmEmptyTarget: hasFlag("--confirm-empty-target"),
      vaultKeyFile,
      vaultKeyEnv: process.env.VAULT_KEY,
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const report = await verifyPostgresAgainstSnapshot(snapshot, target);
  const envFp = vaultKeyFingerprintFromEnv(process.env.VAULT_KEY);
  const expectedFp = snapshot.vaultFingerprint ?? (vaultKeyFile ? vaultKeyFingerprintFromFile(vaultKeyFile) : null);
  const vaultMatches = envFp && expectedFp ? envFp === expectedFp : null;
  if (vaultMatches === false) {
    throw new Error("PostgreSQL data verified, but VAULT_KEY does not match source vault key fingerprint.");
  }
  console.log(JSON.stringify({ ...report, vaultMatches }, null, 2));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
