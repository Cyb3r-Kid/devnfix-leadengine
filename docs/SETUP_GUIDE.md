# Setup and deployment

Already created an owner account? Follow [Workspace mode investigation and activation](WORKSPACE_CONFIGURATION.md) to retain that account and database while configuring production and keeping sending disabled.

## Local development on Windows

Use Node 24.7+ because authentication uses Node's Argon2 implementation and backup/tests use node:sqlite. The verified environment is Node 26.5.0 and npm 11.17.0. From the project root:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run db:migrate
npm run dev
```

Open http://localhost:3000. Create the first owner account with a password of at least 12 characters. No default credentials are created. `APP_MODE=demo` is the default if absent. No Gmail connection or external email sending happens in this mode, even if Google credentials are present. Demo sends are recorded as **Simulated**, not Sent. The app stores your own records; it does not inflate the dashboard with seeded prospects.

In Settings, set company name, postal address, comma-separated permitted countries, signature and a daily limit (1–50). Country matching is case-insensitive and exact. These checks support the owner's eligibility review; they do not decide whether outreach is lawful in a jurisdiction.

Workflow:

1. Create a sourced business contact manually or import CSV.
2. Review its identity, country, website evidence and contact provenance. Record eligibility basis and supporting evidence for the exact contact address and current country.
3. Create a campaign and add prospects.
4. Generate email previews. Members without a usable sourced business contact are skipped; review the prospect record. Individual drafts can also be composed in Email Studio.
5. Review all saved previews, then approve the campaign once. Approval creates immutable version/digest queue jobs.
6. Process the queue or run the worker. Edits to content or membership revoke campaign approval. Pause/resume and emergency stop are available.
7. In demo mode, add a simulated reply from Manage on a prospect to exercise inbox classification and suppression. Follow-ups, meetings and deals can be recorded locally.

## Optional services

Restart after environment changes. Never put provider keys in `NEXT_PUBLIC_` variables.

| Variable | Purpose |
| --- | --- |
| `TAVILY_API_KEY` | Tavily Search API key for online business discovery; manual entry/CSV works without it |
| `HUNTER_API_KEY` | Mailbox deliverability assessment; DNS-only checks never establish mailbox validity |
| `PAGESPEED_API_KEY` | Optional Lighthouse measurements |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional niche suggestions |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional reply intelligence; otherwise deterministic rules |

Install optional research Chromium with `npx playwright install chromium`. Website research follows robots rules and rejects restricted network destinations. Discovery results are candidate sites and require owner review. No Google Maps scraper is included. Businesses without a verified official site can be imported from a permitted source and explicitly marked after review; absence from search is not evidence that no official website exists.

Reply intelligence sends only the selected latest reply to the configured AI provider. Email content is untrusted data. Extraction is advisory, never books meetings, sends replies, or commits prices. Suppression uses deterministic opt-out detection even when AI is configured. The OpenAI integration requests no response storage and falls back to rules on provider/schema errors.

## Live Gmail

1. In Google Cloud, enable Gmail API, configure the OAuth consent screen and an authorized Web application client. Add authorized test users if the app is in testing.
2. Set the exact redirect URI: `https://YOUR_DOMAIN/api/google/callback`.
3. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_ORIGIN=https://YOUR_DOMAIN`, and `APP_MODE=production`. Keep `EMAIL_SENDING_ENABLED=false` while connecting and reviewing the workspace. Only an explicit later `true` permits live send/test operations.
4. For a new installation, generate a 32-byte base64 `VAULT_KEY` and retain it securely. For an existing workspace, preserve the current key as described in WORKSPACE_CONFIGURATION.md. Generate separate random `SETUP_TOKEN` and `WORKER_SECRET` values, at least 32 characters each, only as needed. One command to generate a value is `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Generate each independently. An existing owner does not need a new setup token.
5. For an empty live database, first-owner setup requires `SETUP_TOKEN`. After setup, ordinary sign-in uses the owner's password.
6. Connect Gmail in Settings and grant Gmail readonly + send. The account address is pinned to this workspace. Tokens are encrypted with AES-256-GCM, refresh automatically and stay on the backend. OAuth uses PKCE and state bound to the logged-in user with a ten-minute lifetime.
7. Preserve your existing `DATABASE_URL` and owner account when changing modes. A separate empty database is optional only for a deliberately separate installation. Retain simulated history; simulation reservations are deliberately not promoted into live sends. Preserve the existing local vault key by using its base64 value for `VAULT_KEY` instead of rotating it.

Live sending refuses missing Gmail credentials, a missing encryption key, or a non-HTTPS origin. An API success means Gmail accepted the message, not guaranteed inbox delivery. Ambiguous failures remain **Uncertain**. Search the recorded RFC Message-ID in Gmail Sent before any manual follow-up. The application deliberately does not blindly retry reserved delivery. Unique lead and recipient reservations also prevent automated repeated marketing to the same contact. Follow-ups are reminders, not an automatic second-send sequence.

Signed unsubscribe links work without a session. GET displays a confirmation; POST records permanent suppression. Reply opt-outs and owner-added suppression also block delivery. Do not rotate or lose `VAULT_KEY` without a token migration plan: old encrypted credentials and signed opt-out links depend on it. Demo mode generates a local `data/vault.key` if no environment key is supplied.

## Background processing

With the database configured (`DATABASE_URL`) and `VAULT_KEY` set when in `production`:

```powershell
npm run worker
```

`scripts/worker.ts` connects directly to the database (SQLite locally or PostgreSQL in production), claims queued `BackgroundTask` rows and processes up to ten eligible `SendJob` items per pass (`npm run worker:once` runs one pass and exits). When `VERCEL=1` or `BACKGROUND_TASKS=worker`, `POST /api/worker` (authenticated with `Authorization: Bearer WORKER_SECRET`) enqueues a `"queue"` `BackgroundTask` (`HTTP 202`) rather than executing inside a serverless HTTP request. Do not expose `WORKER_SECRET` in URLs. No jobs send before approval. Paused, cancelled, changed and emergency-stopped campaigns cannot proceed. Safe failures before reservation retry with exponential backoff up to three attempts, then become Blocked. Processing jobs left by a crash require manual investigation; they are not automatically reclaimed.

## Database migrations and backups

```powershell
npm run db:migrate
npm run db:status
npm run db:backup
```

The first migration records the original schema. The second preserves existing records while adding workflow fields and tables; the third adds the queue-to-draft foreign key. SQLite table rebuilds copy existing rows as required for foreign-key/schema changes. New Prisma-generated IDs are UUIDs; legacy IDs and natural provider IDs are retained. Tests verify upgrading an original-schema database without losing sample business records.

For a database created by an earlier session with exactly the original schema but no migration history, back it up, verify its schema, then use `npx prisma migrate resolve --applied 202612040001_baseline` before `npm run db:migrate`. Do not mark later migrations applied unless their exact changes exist. See [Prisma baselining](https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining).

Local backups include the database and local vault file if present. An environment-based vault key must be backed up separately through your secret store. Protect backups as sensitive business data. Restore only while app and worker are stopped, using a verified backup; keep the matching vault key.

## Verified deployment architectures

You can deploy either:

1. **Vercel + PostgreSQL + persistent worker (`scripts/worker.ts`)**: See [Vercel and worker deployment](VERCEL_DEPLOYMENT.md) for PostgreSQL migrations, safe SQLite-to-PostgreSQL data migration preserving existing IDs/accounts/`VAULT_KEY`, Gmail OAuth callback setup, and separate worker hosting.
2. **Single persistent Node service on a VPS** with local SQLite (`data/`): On a Linux host with Node 24.7+ and the source checked out into `/srv/leadengine`:

```sh
cd /srv/leadengine
npm ci
test -f .env || cp .env.example .env
# Edit .env using your host's secret provisioning; configure the live values above.
chmod 600 .env
mkdir -p data
chmod 700 data
npm run db:migrate
npm test
npm run lint
npm run typecheck
npm run build
npm start
```

Use your process supervisor to run `npm start` with working directory `/srv/leadengine` and a separate supervised `npm run worker`. Both must load the same `.env` and persistent database. Next loads `.env`; the worker loads it through dotenv. The app binds localhost:3000. Terminate TLS at your reverse proxy, proxy to `http://127.0.0.1:3000`, and preserve the public `Host` header so same-origin checks pass. For nginx, include `proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;` in the proxy location. `APP_ORIGIN` must match the public HTTPS origin exactly, without a trailing slash.

Keep one application instance: SQLite, process-local authentication/research throttles and token refresh locks are designed for this deployment. Add shared storage/locking/rate controls and tenant authorization before horizontal scaling. Back up before applying future migrations. This session did not deploy a host, configure a real Google project or validate a live mailbox.

## Verification commands

```powershell
npm test
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
npm audit --audit-level=high
```

Service and browser tests each create separate databases under ignored `data/`; they never clear the owner's database. Tests do not send real email. If Chrome is already installed, Windows can run browser tests with `$env:PLAYWRIGHT_CHANNEL='chrome'; npm run test:e2e`. Clear that variable to return to Playwright-managed Chromium.

To verify the built server instead of the development server, first run `npm run build`, then in PowerShell run `$env:E2E_PRODUCTION='1'; npm run test:e2e`. The browser suite sets an India browser timezone and a UTC server timezone, exercises the complete demo workflow, and captures desktop/mobile screenshots in `test-results/`.
