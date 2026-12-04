# Vercel and Worker Deployment Guide

This guide covers deploying **Devnfix LeadEngine AI** on **Vercel** (Next.js App Router web application) paired with a **managed PostgreSQL database** and a **separately hosted persistent background worker** (`scripts/worker.ts`).

## Architecture overview

- **Vercel web tier (`next build --webpack`)**: Serves the UI and authenticated App Router APIs using Node.js `26.x` and `@prisma/adapter-pg` (`PrismaPg`) with `@vercel/functions` `attachDatabasePool`.
- **Managed PostgreSQL**: Canonical schema in `prisma/postgresql/schema.prisma` and provider-specific migration history in `prisma/postgresql/migrations/`. All record IDs remain `TEXT` so legacy/non-UUID IDs (`local`, `owner`, etc.) and natural Gmail IDs are preserved losslessly.
- **Persistent worker (`npm run worker`)**: Runs `scripts/worker.ts` on a persistent Node.js `26.x` host (e.g., Railway, Render, Fly.io, or a VPS) connected directly to the **same PostgreSQL database** and sharing the exact same `VAULT_KEY` and provider environment variables.
- **Database-backed coordination**:
  - `ExecutionLease`: Coordinates `outreach-send`, `gmail-sync`, `gmail-refresh`, `website-audit`, and `queue-process` across serverless instances and the worker.
  - `RateLimitBucket`: Enforces shared login (10 per 10 minutes per email digest) and research provider limits (12 per minute per owner).
  - `BackgroundTask`: When `VERCEL=1` or `BACKGROUND_TASKS=worker`, long-running operations (`gmail-sync`, `discover`/`audit`/`verify`/`suggest`, `campaign-generate`, `queue`, OpenAI `reply-analyze`, and `send`/`test` outreach) enqueue `BackgroundTask` rows (`HTTP 202`) for the persistent worker instead of running inside bounded serverless functions.
- **Deployment safety**:
  - When `VERCEL=1`, SQLite `DATABASE_URL` values and local `data/vault.key` generation are forbidden.
  - Disk-based SQLite backups (`action: "backup"`) are disabled on Vercel and PostgreSQL; use managed PostgreSQL backups and workspace JSON/CSV exports instead.
  - `.vercelignore` and `next.config.ts` `outputFileTracingExcludes` exclude `data/`, `backups/`, `tests/`, and `docs/` from deployment artifacts.

## Required environment variables

Set these in **both** the Vercel project environment and the persistent worker host (never prefix secrets with `NEXT_PUBLIC_`):

| Variable | Required on | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Web + Worker | PostgreSQL runtime connection string (pooled URL allowed; set `DATABASE_POOL_MAX=2` on Vercel) |
| `DIRECT_DATABASE_URL` | Migration CLI | Direct (non-pooled) PostgreSQL URL used by `prisma migrate deploy` and data migration scripts |
| `DATABASE_POOL_MAX` | Optional (default `2`) | Max connections per `pg.Pool` (`1`–`20`) |
| `APP_ORIGIN` | Web + Worker | Exact public HTTPS URL without trailing slash (e.g. `https://leadengine.example.com`) |
| `APP_MODE` | Web + Worker | `production` for real workspace integrations (`demo` keeps email simulated) |
| `EMAIL_SENDING_ENABLED` | Web + Worker | Keep `false` during setup, migration, and OAuth testing; set `true` on both hosts only when authorizing live delivery |
| `VAULT_KEY` | Web + Worker | Base64-encoded 32-byte encryption/HMAC key; **preserve the exact existing key** from `data/vault.key` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Web + Worker | Google OAuth Web application client credentials |
| `WORKER_SECRET` | Web (optional cron) | 32+ random characters for `POST /api/worker` bearer authentication |
| `SETUP_TOKEN` | Web (empty DB only) | 32+ random characters for first-owner setup on a brand-new empty database |
| `WORKER_INTERVAL_MS` | Worker (optional) | Polling interval in ms (`1000`–`60000`, default `5000`) |
| `TAVILY_API_KEY`, `HUNTER_API_KEY`, `PAGESPEED_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `OPENAI_API_KEY`, `OPENAI_MODEL` | Web + Worker (optional) | Optional Tavily business discovery, verification, Lighthouse, niche, and AI reply providers |

## Gmail OAuth callback verification

1. In Google Cloud Console, configure your Web application OAuth 2.0 client with the exact authorized redirect URI:
   `https://YOUR_DOMAIN/api/google/callback`
2. Ensure `APP_ORIGIN` matches `https://YOUR_DOMAIN` with **no trailing slash**.
3. Both `POST /api/google/connect` (`assertOrigin`) and `GET /api/google/callback` verify that the request `Host` matches `APP_ORIGIN` and reject mismatched hosts (such as preview deployment URLs).
4. After deploying, sign in at `https://YOUR_DOMAIN`, open **Settings**, verify the displayed **Gmail OAuth callback URI**, click **Connect Gmail**, and confirm the redirect returns to `/settings?gmail=Connected`.

## Safe SQLite-to-PostgreSQL data migration

Do **not** migrate or modify your existing SQLite database until you have backed it up and verified every step with `EMAIL_SENDING_ENABLED=false`.

1. **Back up the local SQLite workspace and vault key first** (with local app/worker stopped):

   ```powershell
   npm run db:backup
   ```

2. **Initialize PostgreSQL schema migrations** against your empty PostgreSQL database (never copy SQLite `_prisma_migrations` rows):

   ```powershell
   $env:DIRECT_DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=verify-full"
   npm run db:migrate:postgres
   npm run db:status:postgres
   ```

3. **Export a read-only SQLite snapshot** (preserves all IDs including legacy non-UUID IDs, password hashes, sessions, Gmail ciphertext, immutable payloads/digests, approvals, suppressions, and reservations):

   ```powershell
   npm run db:migrate:export -- --source data/leadengine.db --out data/sqlite-export.json --vault-file data/vault.key
   ```

4. **Preserve `VAULT_KEY` in your shell without printing it**, then run the integrity-checked dry run (verifies target emptiness, `VAULT_KEY` fingerprint parity, and runs an atomic insert+rollback check inside PostgreSQL):

   ```powershell
   $bytes = [IO.File]::ReadAllBytes((Resolve-Path data/vault.key))
   if ($bytes.Length -ne 32) { throw "Invalid vault key length." }
   $env:VAULT_KEY = [Convert]::ToBase64String($bytes)
   Remove-Variable bytes

   npm run db:migrate:dry-run -- --snapshot data/sqlite-export.json --target $env:DIRECT_DATABASE_URL --vault-file data/vault.key
   ```

5. **Run the explicit empty-target import** (executes inside a single PostgreSQL transaction and performs full post-commit row count and canonical digest verification across all 33 tables):

   ```powershell
   npm run db:migrate:import -- --snapshot data/sqlite-export.json --target $env:DIRECT_DATABASE_URL --confirm-empty-target --vault-file data/vault.key
   ```

6. **Verify full parity** independently at any time before cutover:

   ```powershell
   npm run db:migrate:verify -- --source data/leadengine.db --target $env:DIRECT_DATABASE_URL --vault-file data/vault.key
   ```

   Remove temporary `data/sqlite-export.json` after verification (it contains password hashes and encrypted tokens; `data/` is gitignored and excluded by `.vercelignore`).

## Worker deployment

Deploy the repository on a persistent Node.js `26.x` host (separate from Vercel) with the same PostgreSQL `DATABASE_URL`, `VAULT_KEY`, `APP_ORIGIN`, `APP_MODE`, `EMAIL_SENDING_ENABLED=false`, and provider keys:

```sh
npm ci
npm run db:generate
npm run worker
```

- For single-pass cron or smoke checks, run `npm run worker:once`.
- Optionally install Playwright Chromium on the worker host (`npx playwright install chromium`) if you want offline accessible-link-name inspection during website audits; otherwise audits record a clear limitation notice and continue.

## Cutover and rollback

1. Deploy Vercel and the persistent worker with `EMAIL_SENDING_ENABLED=false`.
2. Sign in on Vercel with your preserved owner password and check **Settings -> Workspace configuration** (`Storage: PostgreSQL database`, `Background execution: database-backed external worker`, and matching `Gmail OAuth callback URI`).
3. Verify prospects, campaigns, inbox history, and Gmail sync.
4. **Rollback**: Because live delivery stays `false` on both hosts and the original `data/leadengine.db` + `data/vault.key` remain unmodified, you can roll back immediately by reverting DNS/routing to the SQLite host (or restoring a PostgreSQL backup taken before cutover).
5. Enable live sending only deliberately by setting `EMAIL_SENDING_ENABLED=true` on **both** the Vercel project and the persistent worker host.
