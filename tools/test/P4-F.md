# P4-F application regression verification

**30 December 2026 · Passed on local Windows development**

Tested the runtime from `48f84ba` using temporary MariaDB instances, local Worker simulation and synthetic records. All 30 tables matched across the two restore-verified local backups, including schema, per-table counts and full row contents. The tests did not write to the business database, change access settings or call the other hosted app.

## Results

| Check | Outcome |
|---|---|
| Frontend lint and build consistency | Lint passed. All 25 application and 11 signing assets matched fresh in-memory builds. |
| Local safety | Shared database and listener checks, isolated restore, missing-row detection, API shutdown, backup recovery, active session and owner protections passed. |
| Unit tests | 134 passed, zero failed or skipped. |
| Task lifecycle | Two sessions using direct and local Worker routes agreed after dashboard navigation, calendar moves, completion and reload. |
| Browser and integration workflows | All 42 passed. Included Chrome and Edge checks, mobile emulation, keyboard operation, customer and ticket history, approval and signing, tasks, calendar, AMC, quotations, service reports, receipts, challans and PDFs. |
| Local network simulation | Staff routing, address and origin checks, shared reads and writes, stale revisions, task access and revocation passed. |
| Excel catalog workflows | Generated a 146-product workbook and a mixed 147-product, 40-service workbook. Preview, reimport, duplicate names across departments, search, layouts, CRUD, archive and product/service isolation passed. |
| Catalog scale | 42 product and 42 service search comparisons passed. All six 50,000-product scenarios passed, including deep pagination. |
| Ticket scale | 50,000 tickets with 1,000 approvals. Number, customer, GST, status filters, approval changes, linked history, archived records and pagination passed. |
| Performance rerun | All 350 measured requests passed. All 493 server requests completed including sessions and browser reads. No aborts, duplicate calls or browser errors. Peak database connections 11. |
| Backup comparison | Confirmed matching contents despite row order. Detected changed contents, missing rows, schema changes, identical input paths and failed backup checksums in six sample checks. |

Expected database failures were deliberately injected during import, customer deletion and ticket protection tests. The tests verified that these operations rolled back safely.

The short rerun reached 100 simultaneous requests with a p95 of 3.79 seconds. The [two-hour P4-E report](P4-E.md) remains the sustained baseline for this unchanged runtime. Burst latency remains a concern. Neither run establishes hosted capacity. Real email delivery, external signing, physical phones, printers and the separate production deployment were outside these checks.

## Reproduce

Run from the repository root with the existing Windows development prerequisites. The two regression commands below were run separately in order during this verification. The combined command stops on the first failing group.

| Command | Purpose |
|---|---|
| `npm.cmd --prefix frontend run lint` | Check frontend source. |
| `npm.cmd --prefix tools run test:p4f` | Run both groups below. |
| `npm.cmd --prefix tools run test:p4a` | Run local safety, unit, task lifecycle and integration checks. See the [defect map](P4-A.md). |
| `npm.cmd --prefix tools run test:p4f:extended` | Check existing build files, network simulation, both catalog imports, large searches and the performance smoke test. |

The build comparison needs existing staff and signing builds. It reports missing or stale files without replacing them. Catalog workbooks are generated in a temporary directory and removed after use. Performance summaries stay under the ignored `tools/.stage/` directory.

## Database comparison

Keep this separate from synthetic testing. When comparing real local data, take two independent `BackupNow` snapshots around the tests using the existing local safety tool. Keep each verified SQL file with its adjacent `.verified.json` manifest in private storage. Run `node tools/test/compareBackups.mjs "<before.sql>" "<after.sql>"` with their full paths.

The comparison reads files only. It checks each backup against its digest and counts, compares schema excluding dump comments, and compares sorted row hashes including duplicate rows and binary fields. It relies on the local backup format with one INSERT per row. A mismatch or invalid input returns a nonzero exit. Concurrent business edits can also cause differences. Investigate those before considering any restore.
