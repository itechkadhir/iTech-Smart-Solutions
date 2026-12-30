# iTech local development

Use Node.js 24 and start MySQL in the XAMPP control panel. Apache is optional.
This setup uses XAMPP MariaDB on 127.0.0.1 port 3306.

## Ticket history

Use MariaDB 10.11 for the tested descending index and exact no-pad customer
matching. On an existing database, back up first and apply just the
`ALTER TABLE tickets` statement containing `ix_ticket_register` in
`schema.sql`. It also adds `ix_ticket_customer` if missing. The API does not
require new grants or a rewrite of approvals, tickets or signed documents.

Run `npm.cmd --prefix tools run test:p4d` to measure ticket queries on a
disposable database with 50,000 tickets, 10,000 customers and 1,000 signed
approvals. Times are local medians after warmup. Exact counts, substring
searches and verifying the current content of each possible approval still
take more work as the register grows.

## Master Data search

Use MariaDB 10.11 for the tested natural name ordering with `NATURAL_SORT_KEY`
and the UCA 14 collation. Setup adds the `catalog_page` index to both
`products` and `service_catalog`. For an existing installation, back up first
and use only `ensureCatalogSearchIndexes` from `products/migration.js` with
an administrator connection to the intended database. It requests online
index creation without reseeding either catalog. The search works without
the index, but large catalogs can take longer to page.

From the project root, `npm.cmd --prefix tools run test:p4c` compares both
tabs to the original search rules and measures six queries over 50,000
synthetic products. It uses a disposable database. The timings exclude
browser and network latency. Substring searches and exact counts still
inspect matching catalog data in MariaDB.

## First setup on another machine

Run these commands in PowerShell from the project root.

```powershell
Set-Location backend
npm.cmd ci
npm.cmd run setup
npm.cmd start
```

Setup generates backend/.env with a random password, creates itech_service and its tables, and grants the local itech_app account access to them. It expects the default XAMPP root login. If the administrator has a password, supply MYSQL_ADMIN_PASSWORD to the setup process only. Keep the generated .env for later runs. Setup does not replace an existing account password.

In a second terminal from the project root run the following.

```powershell
Set-Location frontend
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

## Product storage

Product names are unique across the catalog. Ticket lines reference a product by ID and keep the saved product name, brand, model, quantity and unit serial numbers. Manual products have a null product ID.

Fresh installations use the products table. Older installations must migrate the catalog and transfer its table permissions before setup. Stop writers, back up MariaDB and restore the backup into a separate database for testing. Use the offline upgrade tools archived with the matching release. MariaDB commits schema changes immediately.

Compare product IDs, names, classification codes and all ticket lines with the backup before applying the same migration to the offline installation. Preserve the original application files and grants for rollback. Restart the matching API and frontend together. If the upgrade fails, restore the pre-upgrade database, grants and application version before resuming writes.

## Regular startup

For the integrated local application, start MySQL in XAMPP, then run `npm.cmd start` from `tools/` and open [iTech](http://127.0.0.1:5173/#tasks). This starts the folder's own API on 127.0.0.1:3101 and signing preview on 127.0.0.1:3112. The portal waits for its own child process and stops if the API port is occupied. It supports on-device signing and local previews. Public signing links require a separately configured deployment.

The local launcher reads database settings from `backend/.env`. The installed service also uses this file and the same `itech_service` database. Changes to records or schema affect both applications. Keep the file in place and coordinate migrations with all database users.

### Local acknowledgement and service report email

Ticket acknowledgements and saved service reports share the local sender in `backend/.env.mail.local`. A separate Git-ignored file, `backend/.env.signing.local`, controls both signing links. With `AGREEMENT_PUBLIC_URL=` blank, Send Email sends a notification and the customer signs on the device. Keep the relevant ticket or report open during remote signing.

To enable remote signing, route a dedicated HTTPS hostname to `http://127.0.0.1:3113` on this PC. Set `AGREEMENT_PUBLIC_URL=https://sign.example.com` using the actual origin without a path, credentials or token. Restart the local app and verify that the public `/sign/` page opens before sending requests. Keep the tunnel and ticket form open until signing is complete. If the tunnel URL changes, update the file and restart before sending new requests. To return to notification-only mode, clear the value and restart. Leave the staff portal, database, local preview and other installation's routes private.

With Node 24.4 or later, `npm.cmd start` builds optimized assets in a temporary directory on each startup. Restart it to see source changes. For automatic reload while editing, run `npm.cmd run dev` from the same directory. Both commands use the same private API and local address.

On a new local XAMPP installation, run `npm.cmd run setup:tasks` from `backend/` once after the base schema exists. The task setup is specific to the local development instance at `127.0.0.1:3306`. It checks for naming collisions, adds the five `tc_*` tables, creates a restricted local account and saves its connection settings in the ignored backend environment file. An existing matching installation can be checked again without replacing its data. No task schema setup runs on normal startup.

The calendar reads the schedule stored on each task in `tc_tasks`. The list, due date, notes, completion and schedule persist across restarts. Personal stars are scoped to browser sessions. Only automated tests under `tools/test/` create disposable databases.

### Separate frontend and backend processes

Start MySQL in XAMPP. Run `npm.cmd start` in backend and `npm.cmd run dev` in frontend in separate terminals.
Open http://127.0.0.1:5173. The Vite development server forwards /api requests to http://127.0.0.1:3101.

## Storage and API

- GET and POST /api/tickets list tickets and create a new ticket. PUT and DELETE /api/tickets/{jobNumber} edit and remove a ticket. PATCH on that URL updates status and optional feedback.
- GET /api/tickets/{jobNumber}/report returns the saved report or null for a ticket without a report. PUT saves or replaces the report fields for that job. The report follows job number changes and is removed with its ticket. Run `npm.cmd run setup` on existing installations to add the service_reports table and permissions.
- GET /api/customers lists saved customers. POST /api/customers/import accepts a `customers` array of up to 5,000 records within a 5 MB JSON request. Optional `rowNumbers` supplies one original Excel row number for each customer. The response gives imported and skipped counts.
- Imports preserve supplied string IDs. Identical repeats are skipped. Conflicting details for the same ID return HTTP 409 and roll back the batch. For rows without an ID, the API checks the complete profile including customer type against saved customers and the workbook. Explicit IDs take precedence. Existing IDs, classifications and ticket links stay unchanged.
- GET /api/customers/{serial}/history returns linked tickets, newest first. Older tickets without a customer ID match on the customer name and either the phone or email.
- PUT /api/customers/{serial} updates the six editable fields (`name`, `contact`, `mobile`, `email`, `gst`, `address`). The customer ID and serial number stay fixed.
- DELETE /api/customers/{serial} removes one saved customer and returns 204. Existing tickets retain their stored customer details.
- PATCH /api/customers/{serial}/history accepts a boolean `hiddenFromHistory`. Only the history list filters hidden customers. Ticket searches still include them.
- Run `npm.cmd run setup` in `backend` when upgrading a Company-only installation. Setup adds the customer fields and permissions and enables both customer types while keeping existing records.
- Customers and tickets support Company and Individual. Customer imports accept either type regardless of case and default to Company when `type` is blank or omitted. Invalid values return HTTP 400 before any insert.
- Blank job numbers are generated on creation. Leaving a number blank on edit keeps the existing number.
- Encode job numbers as URL path segments. Use application/json for writes. Ticket timestamps use UTC at minute precision.
- The application account has no schema administration permissions. Both .env files are ignored by Git. Never put database credentials in VITE_ variables.
- This local development API has no user authentication. Keep it on loopback. A production deployment needs authentication, access controls and a separate API proxy.

## Concurrent edits

Ticket details, customer register rows and master product rows include an opaque `editVersion`. Send it back in `X-Record-Version` when editing or deleting one of these records or changing ticket status. A stale write returns HTTP 409. Reload the record and reconcile the proposed change before trying again. Successful versioned status changes return the new version. Older clients that omit the header retain their existing behavior.

## Paged reads

The original collection endpoints remain available. Search requests use JSON POST bodies to keep customer text out of URLs. The staff app requests numbered batches with a positive, one-based `batch` instead of a cursor. Responses include `rows` and `total`.

| Numbered search | Rows per batch |
| --- | ---: |
| Customer register with `register` and `history` enabled | 60 |
| Ticket list | 60 |
| Tickets filtered by `requestTypes` | 10 |
| `/api/customers/:serial/history` | 5 |
| `/api/tickets/history` | 3 |
| `/api/products/search` with lowercase `term` and boolean `descending` | 10 |

Quotation history accepts `includeCounts: false` to skip the unused validity totals. Run `npm.cmd --prefix tools run test:p5` from the project root for isolated conflict and paging checks.

The earlier read modes remain available.

- `/api/customers/search` accepts `term`, `mobile`, `name`, `history` and a serial cursor called `before`. The first page includes the total. Each page includes up to 64 matches. A request with `presence: true` checks whether to display the picker.
- `/api/tickets/search` returns the total and at most 60 ticket summaries. The search `term` matches all or part of a ticket number or customer details, ignoring case. It accepts the customer search fields plus `status`, `department`, `requestType`, `groupStatus` and UTC minute boundaries `from` and `until` (exclusive). With `expanded: true` it returns only ordered ticket numbers.
- `/api/tickets/page` accepts an `ids` array of up to 60 job numbers and returns matching summaries in that order.
- `/api/tickets/history` accepts a customer grouping `key` and reads the complete matching history independently of ticket filters. The client loads full details when a history entry opens.

`GET /api/tickets?view=filters` supplies the advanced search choices. `GET /api/tickets?view=dashboard&zone=Asia%2FKolkata` returns weighted date and status groups. Use the browser's time zone for the zone parameter.
