# Vercel preparation audit

Inspected the application routes/components, services, Prisma schema and three SQLite migrations, authentication/OAuth, scripts, environment templates, tests and deployment guides before changes. The existing owner database was inspected read-only and a private record/vault fingerprint was saved under ignored `data/` for final preservation checks.

## Existing architecture

Next.js App Router serves the UI and authenticated APIs. Prisma 7 uses a libSQL adapter against a local SQLite file. Password hashes, sessions, owner roles, prospecting/CRM, approvals, immutable message versions, sending reservations, Gmail IDs, suppression, meetings and deals are database-backed. Gmail credentials and unsubscribe signatures depend on an AES/HMAC vault key, supplied by environment in production or generated in `data/vault.key` locally. A persistent Node script currently calls the web worker endpoint every minute. External research and Gmail synchronization execute inside HTTP requests.

## Deployment blockers identified

- SQLite cannot provide persistent shared Vercel storage. Both runtime and Prisma configuration create local files.
- Vault generation on an ephemeral instance would invalidate encryption/signatures between instances.
- The worker HTTP call runs the workload inside Vercel rather than on the persistent worker host.
- Gmail sync, campaign generation/sending and website/search research can exceed request duration limits.
- In-memory send/sync/refresh coordination and login/research rate limits do not coordinate independent instances.
- Local backup commands are unsuitable inside hosted functions.
- The current Prisma history is SQLite SQL and cannot be applied to PostgreSQL.
- No PostgreSQL import, verification, cutover or rollback tooling exists.
- Build artifacts must explicitly generate clients, exclude local secrets/database/test files, and use a supported Node major.

## Preservation requirements

Do not reset or migrate the owner's SQLite source automatically. Retain all IDs (including legacy/non-UUID IDs), owner password hashes and roles, sessions, ciphertext, exact immutable payloads/digests, approvals, suppression and send reservations. PostgreSQL identifiers stay TEXT, not database UUID types. Never regenerate the vault key. Keep live delivery disabled independently on both hosts. New provider-specific migration history belongs only in PostgreSQL; do not copy SQLite `_prisma_migrations` rows.

## Implementation approach

1. Generate PostgreSQL schema/client from the existing canonical model definitions; retain the local SQLite client and history.
2. Add an additive SQLite infrastructure migration and a separate PostgreSQL initial migration for leases, rate buckets and background tasks.
3. Select the correct adapter by database URL; forbid SQLite and local key fallback on Vercel.
4. Persist coordination/rate limits; route long workloads to a separately deployed worker with direct database access.
5. Supply read-only export, integrity-checked dry run, explicit empty-target import, transactional rollback and full value verification.
6. Test both adapters, migration preservation, worker coordination, authentication and browser flows. Document remaining credential/hosting checks honestly.

References checked: [Prisma on Vercel](https://www.prisma.io/docs/orm/prisma-client/deployment/serverless/deploy-to-vercel), [Vercel Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [Vercel function limits](https://vercel.com/docs/functions/limitations), [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server).
