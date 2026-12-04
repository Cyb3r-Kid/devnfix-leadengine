# Workspace mode investigation and activation

## Findings before changes

The original header was chosen by `process.env.APP_MODE !== "production"` in `services/mode.ts`. The account's role, login state and database contents did not choose that label. Only `.env.example` existed; it is a template and is not loaded as an environment file. No active `.env` or provider configuration was present, so the safe demo fallback applied.

Read-only inspection of `data/leadengine.db` found one workspace, one user with the Owner role and a stored password hash, and one unexpired owner session. There were zero leads, campaigns, sends, queued jobs, Gmail accounts, meetings, deals or suppressions at inspection time. Company name was set; postal address and permitted countries were empty. The existing local vault file was present and 32 bytes long. No account, session, business record or vault key was modified by this task.

1. **Data indicator?** The old label was misleading: it described integration mode, not sample data. Accounts and CRM records are real database records in both modes. No sample prospects were installed in this database.
2. **Simulated integrations?** Gmail sends are simulated, sync imports zero messages, and OAuth is disabled in demo mode. AI reply analysis uses rules without OpenAI credentials. Search is unavailable without Brave credentials; manual entry and CSV import work. Research providers are real calls when individually configured, even in demo mode. DNS verification alone does not verify mailbox existence.
3. **Authenticated correctly?** The Owner account and an unexpired associated session were verified. Dashboard routes and API reads require a valid session; owner mutations also require Owner permission and same-origin checks. The server cannot inspect the cookie in an independently opened browser, so the session verification is database evidence plus the protected route behavior, not impersonation of your browser.
4. **Actual persistent storage?** Yes: SQLite on disk at `data/leadengine.db`. `local` is the existing workspace identifier, not a temporary account. Changing email mode does not change the database or create a different account.
5. **Production activation?** Use the staged instructions below, retaining this database and owner. Mode, provider connection and permission to send are separate steps.
6. **Missing configuration?** See the table below. Missing optional providers do not invalidate authentication or persistence.

## Safe fixes applied

- Created an ignored `.env` with the same effective defaults: existing database path, localhost origin, `APP_MODE=demo`, `EMAIL_SENDING_ENABLED=false`. No credentials were invented.
- Reworded the header to **Local workspace · simulated email** and explained that the authenticated account and saved records are real.
- Added an authenticated Settings configuration panel with mode, persistent-storage information and missing production settings; it never returns secret values.
- Added a separate, default-off `EMAIL_SENDING_ENABLED` guard to Gmail delivery and outreach send/test operations. Changing `APP_MODE` or connecting Gmail alone cannot send real email. A disabled worker leaves queued jobs and attempts unchanged.
- Preserved authentication, approval, suppression, limits and emergency stop. No schema change, migration or database reset is required.

The running process must be restarted to load environment changes. If using `npm start`, first rebuild the updated source while the app is stopped, then start it again. Your account remains in the same database.

Validation completed: 79 service tests and both production-browser tests passed, along with lint, TypeScript and production build. Tests used isolated databases. Read-only before/after digests confirmed all existing database records and the local vault key were unchanged. The currently running localhost service still requires login and does not offer first-owner creation. The updated production build is already prepared; restart with `npm start` to load it. Future source edits require a new build.

## Configuration at inspection

| Setting | Observed state | Purpose |
| --- | --- | --- |
| `APP_MODE` | Unset; now explicitly `demo` | Integration mode; independent of account role and Next.js `NODE_ENV` |
| `DATABASE_URL` | Unset fallback; now `file:./data/leadengine.db` | Retains your current database |
| `APP_ORIGIN` | Unset fallback; now `http://localhost:3000` | Exact browser origin; HTTPS required for live delivery |
| `EMAIL_SENDING_ENABLED` | Newly added; `false` | Separate explicit live-send permission |
| `VAULT_KEY` | Missing environment value; existing local key present | Production encryption and signed opt-out links; reuse the existing key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Missing | Gmail OAuth connection |
| `WORKER_SECRET` | Missing | Needed only for the automated worker endpoint |
| `SETUP_TOKEN` | Missing | Needed only for creating the first owner in an empty production database; your existing owner does not need it |
| `BRAVE_SEARCH_API_KEY` | Missing | Optional online lead discovery |
| `HUNTER_API_KEY` | Missing | Optional provider deliverability assessment |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Missing | Optional AI reply analysis; rules remain available |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Missing | Optional niche suggestions |
| `PAGESPEED_API_KEY` | Missing | Optional Lighthouse measurements |

Supabase settings are not missing prerequisites for this implementation: Supabase Auth/PostgreSQL/RLS is not implemented. The existing app uses its own owner authentication and SQLite and needs one persistent Node host.

## Stage 1: keep using your real data safely

The `.env` now contains:

```dotenv
DATABASE_URL=file:./data/leadengine.db
APP_ORIGIN=http://localhost:3000
APP_MODE=demo
EMAIL_SENDING_ENABLED=false
```

Continue creating actual prospects, meetings, follow-ups and deals. Only email delivery is simulated. No production switch is necessary for persistent CRM use.

To load the changes, stop the existing app using Ctrl+C in its terminal. Then either:

```powershell
npm run dev
```

or, for the built server:

```powershell
npm run build
npm start
```

Do not run database reset/seed commands or point `DATABASE_URL` at a new empty database.

## Stage 2: production workspace with sending still disabled

First back up the existing database and its matching key:

```powershell
npm run db:backup
```

Preserve the existing encryption/signing key. Since the newly created `.env` currently has no `VAULT_KEY` entry, this PowerShell command copies the existing local key into it without printing its value. It refuses an existing assignment rather than overwriting it:

```powershell
if (Select-String -LiteralPath .env -Pattern '^\s*VAULT_KEY\s*=' -Quiet) {
  throw 'VAULT_KEY already exists. Preserve it; do not append another key.'
}
$existingVaultBytes = [IO.File]::ReadAllBytes((Resolve-Path data/vault.key))
if ($existingVaultBytes.Length -ne 32) { throw 'Existing vault key is invalid.' }
Add-Content -LiteralPath .env -Encoding UTF8 -Value ('VAULT_KEY=' + [Convert]::ToBase64String($existingVaultBytes))
Remove-Variable existingVaultBytes
```

Edit only `APP_MODE` to `production`, leaving:

```dotenv
DATABASE_URL=file:./data/leadengine.db
APP_ORIGIN=http://localhost:3000
APP_MODE=production
EMAIL_SENDING_ENABLED=false
```

Keep the preserved `VAULT_KEY` assignment in the file. Restart the app. The header will say **Production workspace · sending disabled**. Sign in using your existing account. Production mode here selects real integrations; it does not deploy the app or prove that all external services are configured. Gmail connection/sync needs OAuth credentials. Actual email delivery remains blocked at localhost and by the explicit sending switch.

Environment files such as `.env.local` and shell-provided variables can override `.env`; check effective Settings diagnostics if the label differs after restart. Never put secrets into `NEXT_PUBLIC_` variables or commit `.env`.

## Stage 3: configure a hosted workspace and Gmail, still without sending

1. Deploy on a persistent Node host using SETUP_GUIDE.md. Preserve/copy the current database and matching vault key securely with app and worker stopped. Keep the existing owner; a new empty database is not required. Retain private filesystem access to the database, key and backups.
2. Set `APP_ORIGIN=https://YOUR_DOMAIN` with no trailing slash. Retain `APP_MODE=production` and `EMAIL_SENDING_ENABLED=false`.
3. Configure a Google OAuth Web application with Gmail API enabled and exact callback `https://YOUR_DOMAIN/api/google/callback`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the server.
4. Restart and connect Gmail from Settings. Sign in again at the hosted domain using the same owner credentials; cookies from localhost do not transfer between domains. Connecting grants API access but the separate switch still blocks sending.
5. Complete business postal address, permitted countries, sourced contacts and eligibility evidence. Review fresh email previews with the connected sender. Existing simulated send reservations are retained and cannot be promoted or resent automatically.

## Stage 4: owner enables delivery deliberately

Only when you intend to permit real email, manually set `EMAIL_SENDING_ENABLED=true` and restart the app. This task has **not** done that. Messages still need version-specific approval or campaign approval, eligibility, suppression checks, limits and no emergency stop. Test sends also require the explicit delivery switch.

For background delivery, separately configure a random 32+ character `WORKER_SECRET`, then run `npm run worker` or configure the scheduler. `WORKER_SECRET` alone never authorizes messages. Existing approved jobs may become eligible once sending is enabled, so review the queue before making that change.
