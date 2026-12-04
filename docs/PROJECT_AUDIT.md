# Project audit — 4 December 2026

## Scope and architecture at handover

Inspected every application, service, test, script, schema and configuration file. No README, Git history, existing database, environment secrets, migration history, root layout, page or stylesheet was present. Dependencies were installed. The compatible existing architecture is Next.js App Router + React + TypeScript, Prisma 7 + libSQL/SQLite, Zod validation and a single shared owner workspace. Preserve this architecture; FastAPI and Supabase are not implemented and would require a separate deployment/migration project. SQLite has no Supabase RLS; access must stay behind authenticated server endpoints.

## Working or substantially implemented

- Lead persistence, normalized duplicate identities, atomic CSV import and safe CSV export.
- Sourced contacts, verification evidence, eligibility records, suppression and audit models.
- Public website research with DNS pinning, SSRF restrictions, robots checks and bounded downloads.
- Brave discovery, optional Hunter/PageSpeed/Gemini providers and niche recommendations.
- Gmail OAuth with PKCE/state/session binding, encrypted tokens, refresh, MIME encoding and paginated reply history sync.
- Versioned email rendering, digests, individual approval and transactional send reservations.
- Email Studio, inbox sync/poll components, database backup utility.

## Partial, broken or missing at handover

- No navigable application or authentication form; Studio imports missing CSS.
- Prisma client not generated; incorrect adapter export prevents database startup.
- No migrations, setup/deployment instructions or demo mode.
- Single workspace has no explicit owner/viewer permission enforcement.
- Campaign metadata exists, but no campaign-wide approval, frozen batch, worker, emergency stop or cancel workflow.
- No meetings, deals, follow-up completion or analytics UI.
- Reply rules omit several required categories and structured extraction; no OpenAI abstraction.
- Research-created contact type differs from sending eligibility type.
- DOM text concatenation loses adjacent email addresses; rich renderer has a TypeScript node type error.
- Authentication rate limiting is process-local; deployments must use a single persistent instance or add shared controls.
- Existing unique recipient/lead send reservations deliberately prevent automated repeat outreach. Uncertain delivery must never be blindly retried.

## Initial verification

- Node 26.5.0, npm 11.17.0.
- Existing tests: 25 passed, 1 failed (adjacent public contact text extraction).
- TypeScript: failed (ungenerated Prisma client, adapter export and DOM type errors).
- App startup/build blocked by missing pages/layout/styles and uninitialized database.

## Implementation order

1. Repair foundation; baseline original schema and add incremental workflow migration.
2. Add roles, explicit demo/live boundaries and secure setup configuration.
3. Campaign batch approval, immutable snapshots, queue safety and worker.
4. Reply intelligence, meetings, deals and follow-up completion.
5. Navigable responsive frontend wired to existing and new APIs.
6. Integration/security tests, browser workflow checks, lint/types/build/migrations and documentation.

See IMPLEMENTATION_STATUS.md for final results and limitations; this file records the initial state.
