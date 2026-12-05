# API documentation

All workspace reads require a valid `lead_session` HttpOnly cookie. Mutation routes require the Owner role and exact `Origin`/`Host` matching `APP_ORIGIN`. Responses do not include OAuth tokens or password hashes. The public signed opt-out endpoint and secret-authenticated worker are explicit exceptions. APIs use JSON except the HTML form routes noted below. Use `Content-Type: application/json` for JSON mutations.

## Session

`POST /api/session` uses form data: `mode=setup|login|logout`, `email`, `password`, and setup-only `name`. Live first-owner setup also requires `setupToken`. Only the first account can self-register. Login sessions last twelve hours. Passwords use Argon2id; session tokens are stored as SHA-256 digests. Failed authentication is rate limited in the database (`RateLimitBucket`, 10 attempts per 10 minutes per email digest) and redirects to the login form with a safe error.

## Workspace and CRM

`GET /api/workspace` returns actual leads (contacts, sources, evidence and follow-ups), campaigns, portfolio, conversations, settings, integration flags, suppressions, notifications, drafts, sent records, audit history, meetings, deals and queue jobs. `demo` explicitly identifies simulated mode.

`GET /api/leads?page=1&limit=25&search=studio&country=Canada&status=New&industry=Design&websiteStatus=Unverified&archived=false` provides paginated filtering. `limit` is 1–100. Response: `{records,total,page,limit}`.

`POST /api/workspace` selects an operation using `action`:

| Action | Fields / behavior |
| --- | --- |
| `prospect` | `name`, optional `industry,country,city,website,email,sourceUrl`; normalized identities and emails deduplicate |
| `leadEdit` | `id,name,industry,country,city,website,notes,status,websiteStatus,score`; score 0–100, website evidence explicitly owner-reviewed |
| `archive` | `ids: string[]`, `archived: boolean` |
| `deleteLead` | `id,confirm` exact business name; requires archived lead with no correspondence |
| `csv` | `csv` string; 1–500 rows with `name,industry,country,city,website,email,sourceUrl`; atomic import |
| `contact` | lead `id,email,type=Business|Personal,sourceUrl`; optional `contactId` corrects contact and resets verification |
| `consent` | lead `id,email,basis,evidence`; country is recorded from current lead |
| `followup` | lead `id,dueAt,note` |
| `campaign` | optional `id`, required `name`, optional `industry,country,city,notes,target,templateId,portfolioIds`; update invalidates approval |
| `membership` | campaign `id,ids: leadId[]`, optional `remove=true`; changes invalidate approval |
| `conversation` | conversation `id,status`; Unsubscribe records suppression atomically |
| `suppress` | `email,reason`; normalized permanent suppression |
| `settings` | `companyName,postalAddress,website,signature,countries,dailyLimit,notifications`; optional `defaultPortfolio` array |
| `portfolio` | optional `id`, `name,url,industry,description,technologies,tags,services,thumbnail,active` |
| `deletePortfolio` | `id,confirm` exact project name |
| `read` | mark notifications read |
| `backup` | create local SQLite database backup (disabled on Vercel and PostgreSQL deployments) |

Successful mutations return `{result}`; validation/business-rule errors return `{error}` and HTTP 400. Same-origin/owner failures return 403. Reads without a session return 401. Oversized bodies are rejected. Prisma and provider internals are not returned as errors.

`GET /api/export` downloads safe CSV prospects. `?kind=campaigns` and `?kind=conversations` download JSON. CSV export neutralizes formula-leading values.

## Research

`POST /api/research` supports:

- `discover`: `industry,country` (supports comma-separated international markets), `target` (1–100), optional `city,businessName`; queries Tavily (`TAVILY_API_KEY`), verifies official websites vs directories/social listings (`Website found`, `No website found`, `Uncertain`), extracts evidence-backed public business role emails with syntax/DNS routing status, and ranks `Qualified` (`No website found` + supported public email) first.
- `saveCandidate`: `candidate` with lead, `websiteStatus`, source URLs, and evidence-backed discovered email; saves qualified or reviewed prospects without inventing contacts or bypassing contact verification.
- `audit`: `leadId`; stores measured website findings and explicit limitations.
- `contact`: `leadId,auditId,email`; accepts only an address actually recorded in that audit.
- `verify`: `contactId`; stores DNS/provider findings and provenance. MX routing alone stays Unknown.
- `csv`, `saveNiche`, `campaign`, `suggest`: import or niche helpers retained from the original implementation.

Provider operations are limited in the database (`RateLimitBucket`) to twelve per minute per owner (and discovery searches are additionally capped at eight per minute per owner). Missing optional credentials produce a clear error or a documented rule-based fallback, never simulated provider success. When `VERCEL=1` or `BACKGROUND_TASKS=worker`, `discover`, `audit`, `verify`, and `suggest` enqueue a `BackgroundTask` (`HTTP 202` `{queued: true, taskId}`) for the worker instead of blocking the HTTP request.

## Email Studio and immutable versions

`GET /api/outreach` returns drafts, templates, available prospects/campaigns/projects and sender identity, plus `demo`.

`POST /api/outreach`:

- `save`: optional `id,revision`, plus `input: {leadId,campaignId,to,cc,bcc,replyTo,subject,body,format,signature,portfolioIds,contactName,variables}`. Existing messages require matching revision. Changes increment revision and revoke campaign approval.
- `preview`: `id,revision`; creates immutable rendered payload and digest.
- `approve`: `id,revision,digest,acknowledged:true`; owner approval for the exact individual version. Campaign messages use campaign-wide approval.
- `send`: `id,revision,digest`; requires exact approval, current rendered digest, eligibility, non-suppression, limits and no previous recipient reservation.
- `test`: `id,revision,digest`; explicit owner action sends only to the connected owner mailbox, respects emergency stop, and simulates in demo mode.
- `reject`: `id,revision`.
- `template`: `name,industry,subject,body`.

Version conflicts and safety checks return 409. Provider/database failures return a safe 503. Send results report `status=Sent|Simulated`. A transport failure after reservation records Uncertain and must not be blindly retried. Demo messages never count as delivered-email statistics.

Production `send` and `test` also require `EMAIL_SENDING_ENABLED=true`. The default is disabled, independently of `APP_MODE`. With delivery disabled, the worker does not claim or change queued jobs. `GET /api/workspace` includes authenticated, secret-free `configuration` diagnostics; the mode label never changes authentication or switches databases.

## Campaign automation and business management

`POST /api/manage` returns `{result}` and supports:

| Action | Fields / behavior |
| --- | --- |
| `generateCampaign` | campaign `id`; personalizes and previews one unsent draft per sourced member, using the campaign template or factual default |
| `approveCampaign` | campaign `id`; validates every preview and eligibility in a transaction, freezes versions, records reviewer and revision, queues unique jobs |
| `campaignState` | `id,status=Paused|Active|Cancelled`; resume requires valid current approval |
| `processQueue` | manually run one worker pass |
| `stop` | `enabled: boolean`; global emergency stop |
| `scoreLead` | lead `id`; deterministic score from reviewed website evidence, source, country, industry and mailbox verification |
| `followupDone` | `id,completed: boolean` |
| `meeting` | optional `id`, `leadId,title,startsAt,duration,url,notes,status=Scheduled|Completed|Cancelled` |
| `deal` | optional `id`, `leadId,title,value,currency,stage=Qualified|Proposal|Negotiation|Won|Lost,notes`; Won marks the lead Converted |
| `analyze` | conversation `id`; structured category, requirements, service, explicit budget/timeline/availability and next action; suggestions do not send or commit |
| `demoReply` | lead `id,body`; available only in demo, clearly labels the conversation and processes opt-outs |

`POST /api/worker` uses `Authorization: Bearer WORKER_SECRET` (at least 32 characters). No browser session is needed. Wrong/missing credentials return 401. When `VERCEL=1` or `BACKGROUND_TASKS=worker`, `POST /api/worker` enqueues a `"queue"` `BackgroundTask` (`HTTP 202`); otherwise it runs one queue pass. Jobs are claimed conditionally and coordinated with database leases (`ExecutionLease`) to prevent concurrent duplicate processing. Retries happen only before reservation; blocked and crash-left Processing jobs require owner investigation.

`GET /api/tasks?id=TASK_ID` (or `GET /api/tasks` for recent tasks) requires a valid session and returns the current `BackgroundTask` status (`Queued`, `Processing`, `Completed`, `Failed`), parsed result, and safe error message.

## Gmail and inbox

- `POST /api/google/connect`: starts OAuth and sets encrypted state cookie; disabled in demo.
- `GET /api/google/callback`: validates state, PKCE, user, expiry and granted scopes; stores encrypted credentials and redirects to Settings.
- `POST /api/google/disconnect`: clears local tokens and attempts Google revocation.
- `POST /api/google/sync`: imports messages using paginated history, falling back to bounded-date mailbox indexing if history expired; deduplicates IDs and links known threads/contacts. Demo returns zero without contacting Google.
- `GET /api/google/thread?id=GMAIL_THREAD_ID`: retrieves a Gmail thread for the owner; demo returns an empty, labeled result.
- `GET /api/inbox`: downloads stored conversations/outgoing history.
- `POST /api/inbox`: form `id,status`; updates classification with transactional opt-out suppression.

Reply categories: Interested, Not interested, Pricing request, Portfolio request, Question, Negotiation, Meeting request, Out of office, Unsubscribe, Bounce and Other. Quote-stripped rule matching supplies a fallback. Recognized permanent bounces and abuse reports suppress affected recipients.

## Recipient opt-out

Each rendered message contains a stable signed `/unsubscribe?token=...` link. GET only renders confirmation. `POST /api/unsubscribe` accepts form `token`, verifies its signature, upserts suppression and audit evidence, then redirects to a confirmation. Invalid/modified tokens return 400. No session is required and no unrelated address can be substituted without a valid signature.

## Analytics

Overview/Analytics derives counts from persisted leads, accepted live sends, conversations and deals. Pipeline counts reflect stored statuses; qualification-month counts use the lead creation date. Revenue is grouped by currency without fabricated conversion rates. No open tracking or guaranteed inbox placement is claimed.
