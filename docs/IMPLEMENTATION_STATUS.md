# Implementation status — 4 December 2026

## Owner workspace configuration follow-up

Investigated the Demo Workspace label before changing configuration. It came from an unset `APP_MODE`, not the account role or demo records. Read-only inspection confirmed one actual Owner account, a stored password hash and one unexpired owner session in `data/leadengine.db`. The database had no business leads or campaigns at that time.

Added an explicit ignored `.env` retaining the same database/origin and demo behavior, an independent default-off `EMAIL_SENDING_ENABLED` guard, clearer workspace/email labels and authenticated configuration diagnostics in Settings. The disabled production worker leaves job state/attempts unchanged. See WORKSPACE_CONFIGURATION.md for the complete investigation, missing variables and staged activation preserving the existing account and vault key.

Follow-up validation: **79 service tests, 2 production-browser tests, lint, TypeScript and optimized build passed.** The browser tests verify the authenticated configuration panel. Read-only before/after digests confirmed every owner-database record and the existing vault key unchanged. The existing localhost server returned HTTP 200 with login required and no first-owner setup offer. No migration, account reset, authentication bypass, credential replacement or live email activation was performed. Restart the existing app to load the new source/configuration.

## Preserved foundation

Retained the existing Next.js/Prisma/SQLite architecture, research providers, public-web safety checks, sourced-contact models, Gmail OAuth/token lifecycle, MIME handling, versioned Email Studio and backup utility. See PROJECT_AUDIT.md for the handover inventory and failed initial checks.

## Implemented

- Authenticated, responsive navigation across overview, discovery, CRM, campaigns, Studio, queue, inbox, follow-ups, meetings, pipeline, analytics and settings. Loading, empty, validation, error and success feedback are connected to persisted data.
- Owner account setup/login/logout, explicit Owner permissions on mutations, same-origin protection and production setup token.
- Paginated lead API, CRM editing/archive/deletion, duplicate detection, CSV import/export, source/verification/eligibility evidence, reviewed website state and deterministic lead scoring.
- Campaign member selection, personalized batch generation, stored previews, single campaign approval, frozen revisions/digests, invalidation, pause/resume/cancel and emergency stop.
- Queue foreign keys, unique jobs and transactional send/recipient reservations; guarded worker endpoint and continuous worker script. Safe retries stop after three attempts; uncertain deliveries remain locked.
- Explicit credential-free demo transport and simulated replies. No simulated delivery appears as Sent or as delivered-email statistics.
- Gmail OAuth, refresh, send, thread retrieval, paginated sync, lead/thread matching, bounce/complaint/opt-out suppression and encrypted credentials.
- Eleven reply categories, explicit-evidence extraction, rule fallback and optional OpenAI provider. Model output never authorizes a commercial commitment or sends a reply.
- Follow-up completion, meeting management, deals and actual-data analytics grouped by currency.
- Browser-local meeting/follow-up times are converted to explicit UTC instants before saving, independent of server timezone.
- Signed recipient unsubscribe links, opt-out confirmation endpoint, suppression and audit trails.
- Original-schema baseline plus incremental workflow/queue migrations. Existing records and IDs are preserved; new generated model IDs use UUIDs.
- Pinned direct dependencies and a compatible patched Effect override for the Prisma tooling dependency vulnerability.

## Verification

Verified during implementation:

- 73 service/unit/migration tests pass, including the original research tests, paginated Gmail fixtures, quota errors and rejection of invented AI budget/evidence.
- TypeScript and ESLint checks passed after fixing original and new errors.
- Final optimized Next.js production build passed with all application/API routes compiled.
- All three Prisma migrations applied; database status up to date; schema diff reports no differences.
- Original-schema migration test preserves an existing owner, business and campaign and verifies foreign keys.
- Dependency audit reports zero vulnerabilities after the compatible tooling override.
- Two Playwright browser tests passed against the development server: complete owner setup, business preferences, sourced prospect and eligibility creation, campaign membership/generation/approval, simulated queue delivery, meeting/deal/follow-up APIs, reply analysis, signed unsubscribe, paginated lead search, all core navigation, mobile overflow and unauthenticated/CSRF rejection. No browser runtime errors were recorded.
- Fresh-database CLI deployment of all three migrations passed with no schema drift; the backup command also passed.
- The same two browser tests also passed against `next start` using the final production build (22.4 seconds). Browser timezone Asia/Kolkata and server timezone UTC verified local scheduling conversion. Desktop/mobile screenshots were inspected; no horizontal overflow or browser runtime errors were detected.
- Final `npm run typecheck` passed after production startup. The owner's untouched local workspace is running at http://localhost:3000 in demo mode; HTTP 200 and first-owner setup form were verified. No test user was created in the owner's database.

Final observed results: **73 service/unit/migration tests passed; 2 production-browser tests passed; lint, TypeScript, production build, migration deployment/status/drift, backup and dependency audit passed.** Live-provider and deployment limits below remain explicit.

## Explicit limits

- Live Gmail, OAuth consent/revocation, Hunter, Brave, PageSpeed, Gemini and OpenAI calls require owner-provided credentials and were not exercised against live accounts. Gmail transport/error/sync behavior and demo isolation are covered by fixtures/mocks.
- This is one shared workspace with local owner authentication and SQLite. Supabase Auth/PostgreSQL/RLS, FastAPI, multi-tenant isolation, serverless Vercel deployment and horizontal scaling are not implemented. Deploy on one persistent Node host using SETUP_GUIDE.md.
- Search finds candidate websites. Permitted manual/CSV sources support businesses with no verified official site; absence from search is never treated as proof of no website.
- Follow-ups are review reminders. Repeated marketing to an already reserved lead/address is intentionally blocked. In-app meeting records do not send calendar invitations.
- A crash-left Processing job or an Uncertain delivery requires manual reconciliation with Gmail; it is not automatically retried.
- Emergency stop prevents the next send reservation; it cannot recall a message already handed to Gmail.
- Authentication/research throttles, token-refresh and sync locks are process-local. Keep one app instance until shared controls are added.
- The monthly qualified metric uses lead creation month, not a historical qualification event log. No email-open tracking or currency conversion is claimed.

## Required live configuration

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, HTTPS `APP_ORIGIN`, stable 32-byte base64 `VAULT_KEY`, `APP_MODE=production`, and first-setup `SETUP_TOKEN`. Set `WORKER_SECRET` for scheduled sending. Add optional provider keys only for the features you intend to use. No credentials were invented or existing secret files overwritten.
