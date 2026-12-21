# iTech local development

Use Node.js 24 and start MySQL in the XAMPP control panel. Apache is optional.
This setup uses XAMPP MariaDB on 127.0.0.1 port 3306.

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

## Regular startup

For the integrated local application, start MySQL in XAMPP, then run `npm.cmd start` from `tc-review/` and open [iTech](http://127.0.0.1:5173/#tasks). This launcher uses the existing `itech_service` database via `backend/.env` and a private API port separate from the proxy. Closing the launcher leaves the database and saved records in place.

With Node 24.4 or later, `npm.cmd start` builds optimized assets in a temporary directory on each startup. Restart it to see source changes. For automatic reload while editing, run `npm.cmd run dev` from the same directory. Both commands use the same private API and local address.

On a new local XAMPP installation, run `npm.cmd run setup:tasks` from `backend/` once after the base schema exists. The task setup is specific to the local development instance at `127.0.0.1:3306`. It checks for naming collisions, adds the five `tc_*` tables, creates a restricted local account and saves its connection settings in the ignored backend environment file. An existing matching installation can be checked again without replacing its data. No task schema setup runs on normal startup.

The calendar reads the schedule stored on each task in `tc_tasks`. The list, due date, notes, completion and schedule persist across restarts. Personal stars are scoped to browser sessions. Only automated tests under `tc-review/test/` create disposable databases.

### Separate frontend and backend processes

Start MySQL in XAMPP. Run `npm.cmd start` in backend and `npm.cmd run dev` in frontend in separate terminals.
Open http://localhost:5173. The Vite development server forwards /api requests to http://127.0.0.1:3001.

## Storage and API

- GET and POST /api/tickets list tickets and create a new ticket. PUT and DELETE /api/tickets/{jobNumber} edit and remove a ticket. PATCH on that URL updates status and optional feedback.
- GET /api/tickets/{jobNumber}/report returns the saved report or null for a ticket without a report. PUT saves or replaces the report fields for that job. The report follows job number changes and is removed with its ticket. Run `npm.cmd run setup` on existing installations to add the service_reports table and permissions.
- GET /api/customers lists saved customers. POST /api/customers/import accepts a JSON object with a `customers` array of up to 5,000 records and a 5 MB request limit. It returns imported and skipped counts. Existing IDs are skipped, and the first occurrence of a new ID wins.
- GET /api/customers/{serial}/history returns linked tickets, newest first. Older tickets without a customer ID match on the customer name and either the phone or email.
- PUT /api/customers/{serial} updates the six editable fields (`name`, `contact`, `mobile`, `email`, `gst`, `address`). The customer ID and serial number stay fixed.
- DELETE /api/customers/{serial} removes one saved customer and returns 204. Existing tickets retain their stored customer details.
- PATCH /api/customers/{serial}/history accepts a boolean `hiddenFromHistory`. Only the history list filters hidden customers. Ticket searches still include them.
- Run `npm.cmd run setup` in `backend` when upgrading an existing installation. Setup adds the customer fields and permissions and converts older customer and ticket categories to Company while keeping record IDs.
- Customers and tickets use Company as the only type. Omit `type` on new requests to use the default.
- Blank job numbers are generated on creation. Leaving a number blank on edit keeps the existing number.
- Encode job numbers as URL path segments. Use application/json for writes. Ticket timestamps use UTC at minute precision.
- The application account has no schema administration permissions. Both .env files are ignored by Git. Never put database credentials in VITE_ variables.
- This local development API has no user authentication. Keep it on loopback. A production deployment needs authentication, access controls and a separate API proxy.

## Paged reads

The original collection endpoints remain available. Search requests use JSON POST bodies to keep customer text out of URLs. These four routes only read records.

- `/api/customers/search` accepts `term`, `mobile`, `name`, `history` and a serial cursor called `before`. The first page includes the total. Each page includes up to 64 matches. A request with `presence: true` checks whether to display the picker.
- `/api/tickets/search` returns the total and at most 60 ticket summaries. It accepts the customer search fields plus `status`, `department`, `requestType`, `groupStatus` and UTC minute boundaries `from` and `until` (exclusive). With `expanded: true` it returns only ordered job numbers.
- `/api/tickets/page` accepts an `ids` array of up to 60 job numbers and returns matching summaries in that order.
- `/api/tickets/history` accepts a customer grouping `key` and reads the complete matching history independently of ticket filters. The client loads full details when a history entry opens.

`GET /api/tickets?view=filters` supplies the advanced search choices. `GET /api/tickets?view=dashboard&zone=Asia%2FKolkata` returns weighted date and status groups. Use the browser's time zone for the zone parameter.
