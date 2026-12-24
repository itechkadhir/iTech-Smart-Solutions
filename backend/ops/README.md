# P0 through P4 release and recovery checks

These are manual operations. The server does not run migrations, make backups, schedule jobs or restore data.

## P4 verification and operating limits

Run the following checks only in the isolated test environment from `tc-review`. They use synthetic records. Keep the live database, production credentials and real recipients out of the test environment.

- **ITQ-17 · Restart checks.** Both `npm test` and `npm run test:release` now run `test/approvalRestart.mjs`. Require both restart groups to pass, covering New Ticket, View Tickets and Service Reports. They use a mock mailbox.
- **ITQ-18 · Shared access exception.** The staff link grants shared access. A Tasks session cannot establish who made a change. If access must be revoked, rotate the shared credential through the existing process and verify the previous link and cookie are rejected. Before widening access, agree a staff identity provider, mapping from named accounts to permissions, individual revocation and audit retention. Test removal of one account while another retains access. This change does not introduce named accounts.
- **ITQ-19 · Session stars.** `node test/p3.mjs` measures retained rows after three groups of ten synthetic actors star a shared task. Each new session starts with no visible stars. For trend monitoring, record only the aggregate `SELECT COUNT(*) FROM tc_stars` at regular intervals. The table has no creation time and a session can renew. Row age and ownership cannot be inferred from the count. Preserve rows until a retention policy and a reliable expiry signal are approved.
- **ITQ-20 · Quotation search.** Run `node test/quotationSearch.mjs` for early, last-row and absent matches at 1,000 and 10,000 quotations. Compare the query plan and median of five warm API calls on the same machine. The primary index orders results but partial product matches can still read every candidate. If latency exceeds the agreed search budget, benchmark a separate searchable product-name projection before any schema change. Compare historic product names, partial matches, result order and cursors against the current API.
- **ITQ-21 · First PDF export.** `node test/firstUse.mjs` measures cold export, module load and render separately in Chrome with fourfold CPU slowdown. Compare Latin and mixed Tamil and Hindi reports. Repeat on a representative phone before changing fonts. Check that every script renders and that opening the application alone does not fetch PDF assets.
- **ITQ-22 · Board capacity.** Route backend stderr events with `event` equal to `board-near-capacity` to the designated operator through the approved log collector. Deduplicate per installation. Warnings occur after writes at 1,800 tasks or 90 lists. Test the collector with a synthetic warning before relying on it. `node test/p3.mjs` checks emission at 2,000 tasks and rollback when task 2,001 is attempted. Confirm a restorable backup, identify completed task trees including recurring links and stars, and obtain retention approval before any archive. Rehearse restore, counts, revision checks and search in isolation first. No external notification, archival job or limit increase is configured here.

## P3 release checks

Ship the backend and shared directory together, including shared/reports. Build the staff and signing sites from the same revision. Retain all emitted assets, including script-specific PDF fonts, while old clients are open. The Quotation module adds one table through `backend/quotations.sql` in the existing setup. The staff account needs SELECT, INSERT and DELETE on quotations and column-level UPDATE on the customer, subject, reference, validity, products and total fields. Existing installations must apply the grants in backend/migrate.js before enabling edit and delete. The ID, creation request ID and creation time cannot be edited. Setup also adds optional subject, reference and validity date columns to an existing quotation table. Earlier quotations have empty values. Keep the table and columns on rollback.

Quotations retain customer and product snapshots independently of later register changes and deletions. Include them in protected backups and retention reviews. Export and Print on a new quotation save it first. Both price fields apply to one unit. The inclusive price is multiplied by quantity after per-unit rounding. Verify creation, search and PDF output on the private staff site in staging.

Use the backend setup command below. The approved core tables are `customers`, `tickets`, `ticket_signatures`, `ticket_email_links`, `report_email_links`, `service_reports`, `product_categories`, `product_types`, `ticket_products`, `ticket_product_serials`, `quotations` and `itech_schema_releases`. Tasks and Calendar add `tc_schema`, `tc_revisions`, `tc_tasks`, `tc_lists` and `tc_stars` through the existing setup:tasks command. The release suite checks both inventories on a fresh disposable installation.

New Ticket, View Tickets and Service Report email approvals use `signing/approvalLinks.sql` and `signing/reportLinks.sql` via setup. The staff database account needs SELECT, INSERT, DELETE and UPDATE(viewed) on ticket_email_links and report_email_links. Restarting the same backend with the same database and signing origin preserves unexpired links. A restore from an older backup can also restore revoked links. Before reconnecting a restored database, invalidate any restored pending links and resend from View Tickets as needed.

Ticket signatures and the original signed summary persist. Signed Service Reports retain the reviewed snapshot, drawing, consent, timestamp, signer name and optional remarks and rating in `service_reports.details`. Protect backups accordingly. PDF files are generated on demand. The old backend/signing/setup-local.js, migration.js and 001.sql are retired. Leave existing archives untouched and request a separate review for unexpected objects.

The release suite measures first-use PDF and workbook costs with fresh Chrome instances, 4× CPU throttling, a mobile viewport and synthetic files. Compare compressed JS bytes and timings across comparable runs. Page heap samples exclude workers and native allocations and can miss short peaks. Check a physical phone separately before setting a time budget.

## Release sequence

1. Agree a maintenance window, finish pending agreements and save open drafts. Confirm access to an independent, recoverable backup. Keep the previous Worker, frontend and API builds together.
2. In a disposable copy first, confirm the MariaDB schema, engine and privileges. Use MariaDB 10.11 with InnoDB. The release harness uses 10.11.19. Check existing object definitions and available space before any change. The following is the cumulative DDL preview. Use the versioned setup for the release so it also records and validates the schema checkpoints.

```sql
ALTER TABLE ticket_signatures
  ADD COLUMN IF NOT EXISTS originalSummary JSON NULL,
  ADD COLUMN IF NOT EXISTS creationKey BINARY(32) NULL,
  ADD UNIQUE INDEX IF NOT EXISTS uq_ticket_creation (creationKey);
ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS editVersion CHAR(32) CHARACTER SET ascii NULL,
  ADD COLUMN IF NOT EXISTS createRequestId CHAR(36) CHARACTER SET ascii NULL,
  ADD COLUMN IF NOT EXISTS createPayloadHash BINARY(32) NULL,
  ADD UNIQUE INDEX IF NOT EXISTS uq_ticket_request (createRequestId),
  ADD COLUMN IF NOT EXISTS legacyDisputed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD INDEX IF NOT EXISTS ix_ticket_dashboard (status, date),
  ADD INDEX IF NOT EXISTS ix_ticket_date (date DESC, createdAt DESC, id ASC),
  ADD INDEX IF NOT EXISTS ix_ticket_customer (customer, date DESC, createdAt DESC, id ASC);
SHOW CREATE TABLE ticket_signatures;
SHOW CREATE TABLE tickets;
```

3. Once approved, run `npm run setup` from backend against the intended local database during the maintenance window. This is the existing full setup, including account grants, product seeding and historical backfill. It requires an administration account. Prevent concurrent writes. Setup uses an advisory lock and records the schema checksum and checkpoints in `itech_schema_releases`. Verify that the release row says `verified` and that the command succeeded, including grants. On interruption, check the cause, restore the same release inputs and rerun. DDL cannot be rolled back as one transaction. Never edit the checksum to force a rerun. Increment the release identifier for subsequent schema or catalog migrations. Confirm the nullable binary column and single-column unique index. Keep the existing SELECT and INSERT grants. Install the locked frontend dependencies with `npm ci` to include both new font packages. Build the staff app and signing site with `npm run build` and `npm run build:signing` from frontend. Release the API, staff Worker and UI together. Refresh open tabs. Each new ticket draft has a unique creation request ID. Verify the nullable request ID and payload hash columns and unique request index. Retrying the same unsigned draft returns the saved job while the ticket exists. Reopening a new form starts a distinct request. Product and category edits and deletes, ticket edits, status changes and deletes now require the same version header as customer edits and report saves. Old clients missing the version header get HTTP 428. Stale saves get 409. Copy unsaved edits before reloading the latest data.
4. Check private `GET /api/ready` through the staff session and directly on the trusted loopback API. Expect 200 when the signing listener, configured agreement listener, staff configuration, signing bundle and database query are available. The public `/api/health` remains the existing connectivity check. Readiness does not send mail, confirm external routing, exercise database writes or test SMTP. Alert on readiness failure. Use a separate test environment to exercise a signed creation.
5. To roll back, quiesce writes and revert all three builds together. Retain the additive columns, indexes and ledger. During rollback block destructive actions on the old build, which cannot enforce the new legacy dispute flag or version checks. Do not delete signature rows. Review any creation with an uncertain outcome before retrying. Uncommitted approvals are lost on process restart.

## Shutdown and release checks

Run `npm run test:release` from tc-review on a dedicated Windows runner with Node 26.15.0, XAMPP MariaDB 10.11.19, Chrome and Edge. This installs locked dependencies in a disposable copy. Use `npm test` for the same checks with installed dependencies. Archive the source fingerprint and test log with the release. Both use a synthetic verifier, loopback listeners and a temporary database. The normal staff launcher still connects to operational data. Never run browser automation against its URL.

Use one API process for staff and signing listeners. Finish outstanding handoffs first. Request a graceful stop through SIGINT, SIGTERM or the local launcher's IPC shutdown command. During drain, readiness returns 503. New signing sessions stop and existing approvals have up to 60 seconds to finish. The process has a further 30 seconds to close resources. Forced Windows termination, power loss or host failure can still lose pending approvals. Pending transfers remain in memory only. Check ticket history before requesting a new agreement. Keep the active version available until the new one passes readiness. A second origin and tunnel failover still require an infrastructure rehearsal.

The API uses at most five connections and 25 queued acquisitions per pool. Acquisition, SQL statement, application work, browser and ordinary Worker limits are 3, 15, 24, 28 and 30 seconds respectively. The work deadline is checked between statements. It does not cancel commits. Do not blindly retry writes after a timeout. Operational logs contain request IDs, route templates, response codes and durations. Use restricted log storage and set a retention period before launch.

## P2 release checks

Use a fresh setup connection dedicated to the target database. Verify release `20261223-ticket-requests-v3`, the nullable JSON column and the covering index above. Plan enough free space and time for building the index. The operational database must be upgraded before running this source. Release both Workers with the compatible backend, portal and signing build. Close old report and ticket tabs before switching. On rollback keep the additional objects and deploy the prior matching set together. Do not rerun the older setup against a newer ledger.

New signed tickets retain the original customer-facing summary, including amounts, products and terms, for the lifetime of the creation signature. Treat it as sensitive customer data in backups. Older rows remain null. Verify View Tickets with an amended amount, and confirm a different customer cannot inherit the summary. Remote report signatures and ratings require the matching receipt and report version. After a lost response, reopen the report to check for a saved signature before retrying. Block report writes during a rollback to any version that cannot enforce the signed report lock. A process restart clears the short-lived receipt cache.

For separate client quotas, configure the same dedicated, randomly generated `SIGNING_PROXY_KEY` (at least 32 characters) as a secret only in the customer signing Worker and backend. Never reuse the staff credential. Confirm [Cloudflare client header behavior](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip) for the actual route, including any Worker subrequests. Keep the listener restricted to loopback and the dedicated binding, and synchronize clocks. Without matching configuration or a trusted client address, the origin keeps its socket-based quota. Test independent clients through an authorized staging tunnel before rollout. Limits are 60 admitted actions per client and 600 per listener per minute. Customers sharing one public address can share the same quota.

Email acceptance does not establish delivery. A definite rejection allows retry after 10 seconds. Unknown or accepted outcomes have a 60-second hold. Each mail flow also admits at most 30 attempts in one minute. Check the recipient before manually retrying an uncertain send. Attempts are process-local.

Monitor `legacy-read` events for older clients. Continue using cursor pages for new consumers. Keep task updates on the revision-checked API. The one-board cache rechecks the database revision on every operation and never caches personal stars. A `board-near-capacity` warning means at least 1,800 tasks or 90 lists. Plan a separately reviewed archive before the 2,000 task or 100 list limits. Do not purge tasks or stars as a release step.

## Rehearse without real customer data

From `tc-review`, with project dependencies installed, Chrome and XAMPP available, run `node test/p0.mjs` and `node test/recovery.mjs`. Each creates a temporary loopback MariaDB instance with random credentials. The recovery drill populates all tables, checks refusal of damaged archives, overwrites and unsafe targets, and compares checksums. It never connects to the application database.

## Manual encrypted backup

Wait for a protected off-machine destination, approved recovery time and maximum data loss, retention, access and key custody arrangements. Use a dedicated Windows account with restrictive file ACLs. Keep the key separate from the archive, outside the project and backed up independently. Store exactly 32 random binary bytes per key. For a new key, from an approved secure directory use the following command once. Keep the same key for verification and restore.

```powershell
node -e "require('node:fs').writeFileSync('recovery.key',require('node:crypto').randomBytes(32),{flag:'wx',mode:0o600})"
```

Use a restricted MariaDB client option file with only a [client] section containing user and password. Use a read-only backup account with the privileges needed by mysqldump. Keep passwords out of arguments, Git and logs. The default utilities directory is C:/xampp/mysql/bin. Use ITECH_MYSQL_BIN for an approved alternative. Only local TCP connections are supported.

The following are examples for an isolated test instance, from the backend directory. Replace the example paths and port with test values. Use a unique archive path each time.

```powershell
node ops/recovery.mjs backup X:/lab/drill.bak K:/keys/recovery.key C:/private/reader.ini 43307 synthetic
node ops/recovery.mjs verify X:/lab/drill.bak K:/keys/recovery.key
node ops/recovery.mjs restore-test X:/lab/drill.bak K:/keys/recovery.key C:/private/restore.ini 43308 itech_restore_drill
```

The tool streams a single-transaction logical dump through gzip and AES-256-GCM. It verifies the completed archive. Freeze schema changes and check all tables are transactional during export. A nonzero exit requires investigation. Quarantine incomplete files. Never treat an unverified archive as a recovery point.

Restore only from trusted, immutable backups on an isolated host. Use a separate account with access only to a new empty test schema named itech_restore_* on a non-3306 port. Verify the archive before restore. If restore fails, quarantine the partial schema and retry with a fresh empty one. Compare counts, checksums, foreign keys, saved reports, signature links, catalog and Tasks/Calendar state with the source snapshot. Re-provision least-privilege grants separately and run read/write smoke tests as each application account. Record elapsed time and the last recovered transaction.

This tool covers the application's database tables. It does not capture server accounts, grants, environment files, certificates, Worker secrets or binary logs. Protect and rehearse those separately. Point-in-time recovery, immutable off-site replication, retention, scheduled execution, alerting and a timed independent restore are still release requirements. No production restore command is provided.
