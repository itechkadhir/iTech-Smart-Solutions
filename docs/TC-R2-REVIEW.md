# iTech Tasks and Calendar R2.0 | P1 to P3 staging review

## Shared development mode after P7

The local portal and the development staff Worker both use the local API on port 3101.
The two opt-in settings below keep the existing installation board. Access follows
the staff portal's network policy. With all networks enabled, anyone with the link
can read and edit shared tasks, reminders and calendar holds without signing in.
Stars remain per session. No external notifications or calendar sync are enabled.

1. Verify a local development backup. With an existing XAMPP team board and its
   separate database account, run `node backend/tc/setup-local.mjs --shared-r2`
   once from the repository root. This validates R1 before adding the reminder
   and hold tables. Startup does not perform migrations.
2. Only in the local ignored `backend/.env`, set `TC_R2_ENABLED=true` and
   `TC_R2_SHARED_DEV=true`. Keep the master switch enabled. Restart the local
   development portal and refresh open tabs. Check both sites for `r2: true`
   on the availability response. Do not copy session tokens into logs.
3. To roll back, remove both R2 settings and restart the development portal.
   The original board stays available. Reminder and hold data stay in the database
   and become visible again when shared R2 is re-enabled.

The shared option is limited to the development bridge. A configured private
session resolver takes precedence and cannot fall back to shared access.
Run `npm --prefix tools run test:network` for the disposable upgrade and rollback tests.

## Historical P1–P3 staging review

The rest of this document describes the earlier private-board staging setup.

## P1 scope

P1 adds a server switch and a trusted session adapter to the existing Tasks and Calendar mount.
The disposable test host supplies a synthetic provider. The normal app has no R2 login provider.
Existing screen components, text sizes, colors, sidebar entries and hash routes are unchanged.
No ZIP demo, SQLite file, real user, credential or customer record is used by the P1 harness.

## Switch and rollback

The server reads settings at startup. The development launcher takes both switches from its
existing configuration allowlist. No configuration file was edited.

| TC_ENABLED | TC_R2_ENABLED | Access |
| --- | --- | --- |
| false | any | Both entries hidden, all module requests rejected |
| enabled or omitted | absent or anything except the exact string true | Existing shared team behavior |
| enabled or omitted | true, no provider or separate pool | Module unavailable, no fallback to shared sessions |
| enabled or omitted | true, approved provider and separate pool | Only current, authorized private member boards |

Keep TC_R2_ENABLED unset in the normal application. In staging, start another fixture with
the switch false to return to the existing module. The test confirms that neither board is
deleted when the selected configuration changes. No SQL rollback is needed for P1.

## Authorization contract

A future host integration supplies resolveSession(req) to taskAccess. It must authenticate
the session and verify current membership in the active workspace on every call, including
the check before transaction commit. It must return null for revoked or invalid sessions.
The adapter consumes active, expires (UTC epoch milliseconds), opaque member and workspace
references, a unique session binding, a CSRF token, permissions and a valid workspace zone.
References, binding and CSRF use 16 to 128 ASCII letters, digits, underscores or hyphens.
The two grants are tc:read and tc:write. Writing also requires read access.

The private board is scoped by workspace and member. The actor is stable across authenticated
sessions for that member in that workspace. The binding varies with session, workspace,
member, permission set and zone. Work and Personal remain display labels.
There is no mapping of individual identities to historical shared rows.

The existing GET /api/tc/availability response adds r2=true only for authorized R2 sessions.
GET state, today, search, tasks/:id and POST state under /api/tc share the selected resolver.
No parallel endpoint or unguarded fallback was added. Existing binding, exact-origin,
CSRF, revision, scope and record checks remain in force. No client identity fields are used.

## Change manifest

| File | P1 change |
| --- | --- |
| backend/local.mjs | Pass through the optional server switch |
| backend/server.js | Select one access policy and report actual module readiness |
| backend/tc/routes.mjs | Expose the R2 capability on authorized availability responses |
| backend/tc/r2Access.mjs | New switch selector and identity mapping |
| tools/test/stage.mjs | Inject synthetic settings only into the temporary server copy |
| tools/test/tcR2Stage.mjs | New loopback fixture with two synthetic members and two workspaces |
| tools/test/tcR2Access.test.mjs | New flag and identity unit checks |
| tools/test/tcR2Access.mjs | New HTTP, database and browser checks |
| docs/TC-R2-REVIEW.md | P1 review and verification instructions |

## Verification

Run from the tools directory with the existing local test dependencies, Windows MariaDB
test binaries, Chrome and Edge. The staging helpers build into temporary directories and
verify the database data directory before creating the synthetic fixture.

```powershell
node --test test/tcR2Access.test.mjs
node test/tcR2Access.mjs
npm.cmd test
```

| Check | P1 result |
| --- | --- |
| Strict switch, invalid identities, stable private references | 3 unit tests passed |
| Disposable MariaDB 10.11.19 | Existing five R1 tables only, no R2 DDL |
| Two members across two workspaces | Private read, search, open, modification and stars isolation passed |
| Session and transaction checks | Read-only, missing provider, cross-origin, CSRF, stale revision, scope switch and mid-write revocation passed |
| Chrome headless | New R2 navigation checks passed for permitted and unavailable sessions |
| Existing regression suite | 9 model and time-zone tests plus integration checks passed, including unchanged non-feature schema, records and host API results |
| Installed Chrome and Edge headless | Legacy desktop and emulated touch flows passed |

Physical Android, iOS, Firefox and WebKit were not tested. The R2 interaction changes,
reminders and holds are outside P1. No R2 migration, account grant, deployment, provider
sync, notification, or live environment test was performed. The next review covers additive
MariaDB objects in disposable staging. Real identity mapping, historical board access,
physical device acceptance and any rollout require separate review.

## P2 additive MariaDB migration and rollback

P2 is limited to disposable staging. The application has no hook that runs the upgrade on
startup, during a request, or when its feature flag changes. The existing R1 setup still
creates only R1. It can verify both complete schema versions.

### Manifest and schema diff

| File | P2 change |
| --- | --- |
| backend/tc/002.sql | Two new InnoDB tables and their scoped keys and checks |
| backend/tc/migration.mjs | Explicit staging upgrade and shared validation of versions 1 and 2 |
| tools/test/tcR2Migration.mjs | New synthetic migration, scope, rollback and collision checks |
| tools/test/tcR2Stage.mjs and tools/test/tcR2Access.mjs | Share P1 clients and scoped test pools |
| tools/test/stage.mjs and tools/test/run.mjs | Share the schema and row inventory comparison |
| docs/TC-R2-REVIEW.md | Record P2 results and limitations |

- The migration adds `tc_reminder`, keyed by workspace, board member and task ID. A composite
  foreign key requires the same owner in `tc_tasks`. Each task can have at most one reminder.
  The local date and minute (0–1439) represent timing metadata only.
- `tc_hold` uses workspace, board member and hold ID. Its owner must exist in `tc_revisions`.
  It needs no task. Its date index starts with the two ownership columns. Holds have a
  nonblank title, start minute (0–1439) and duration (1–1440 minutes). Overnight holds use one row.
- Both tables use the host date range from 1000-01-01 through 9999-12-28.
  A new version 2 signature is appended to `tc_schema`. The five R1 definitions, version 1
  signature, original rows and schedules are preserved. No host foreign keys, triggers,
  scheduled jobs, imports or new application permissions are installed.

### Test procedure and results

From the local tools directory run `node test/tcR2Migration.mjs` to create a temporary
loopback MariaDB fixture. The fixture generates its own credentials and verifies its data
directory. Only the disposable test principal receives CRUD grants on the two new tables.
The migration requires explicit boolean opt-in, the synthetic database, a temporary staging
data directory, a nonstandard port, autocommit, foreign keys and constraint checks enabled,
and no open transaction. It serializes schema checks and creation with the R1 advisory lock.

Verified on disposable MariaDB 10.11.19:

- Disabled calls were no-ops. Simulated wrong database, port, directory and unsafe session
  settings were rejected. An actual open transaction was also rejected.
- Exactly two empty tables and one new version marker were added. Reruns with empty and
  populated tables made no changes. The R1 checker accepted the completed upgrade.
- Foreign or incomplete tables, a changed R1 signature, missing R2 marker and altered R2
  schema were refused. All 23 non-feature tables and their rows, triggers, routines and
  events matched the pre-migration inventory.
- Cross-member and cross-workspace references, duplicates, invalid dates, times and
  durations were refused. Independent and overnight holds were accepted. The host account
  could not access either new table. The test feature account could not edit schema history.
- A reminder deletion and hold update were rolled back together. Switching off, on, off
  and on again preserved the original board and the stored feature rows. A new R1 session
  does not inherit another session's stars. Both original and new sessions were compared
  with their respective pre-upgrade behavior.
- The P1 identity tests and existing Tasks and Calendar regression suite passed again.
  Browser coverage of existing behavior used headless Chrome and Edge with emulated touch.
  R2 reminder and hold interfaces and their API operations are outside P2.

### Rollback boundary

Rollback selects the existing R1 access path and preserves both new tables. Verify the
legacy board and deny previous R2 bindings. The test compares the feature inventory before
and after switching back. MariaDB DDL commits implicitly. A partial migration is refused
on retry and is never silently adopted or deleted. Discard a damaged synthetic fixture and
repeat with a fresh one. A live recovery procedure and any real deployment remain unapproved.

## P3 backend operations and persistence

P3 uses the existing same-origin Tasks and Calendar endpoints. Only the disposable fixture
injects the trusted R2 provider. The normal launcher has no R2 provider. No environment
settings, UI files, production credentials, email jobs or calendar providers changed.

### Changed files

| File | P3 change |
| --- | --- |
| backend/tc/routes.mjs | Pass the server-selected R2 capability into the request validator and store |
| backend/tc/policy.mjs | Separate R2 action and field allowlist with strict IDs and intents |
| backend/tc/store.mjs | Include scoped metadata in the existing transaction and revision check |
| backend/tc/r2Operations.mjs | Task actions, placement, recurrence, reminder validation and quick dates |
| backend/tc/r2Storage.mjs | Reminder and hold queries and serialization |
| tools/test/tcR2Stage.mjs | Shared, explicit preparation of R2 storage and synthetic permissions |
| tools/test/tcR2Access.mjs and tools/test/tcR2Migration.mjs | Exercise the staged API against the verified P2 tables |
| tools/test/tcR2Operations.mjs | End-to-end operation, authorization, data and replay tests |
| docs/TC-R2-REVIEW.md | API contract, test evidence and pending work |

### API contract for the next UI phases

Authenticated callers use `POST /api/tc/state` with `{expectedRevision, action}`. Identity,
workspace and star actor are resolved by the server. A request operates on the current
member's own board. The session binding and same-origin CSRF checks remain mandatory.
A successful action commits exactly one revision. A stale revision returns HTTP 409.
Refresh after a conflict. Do not replay automatically.

| Action | Fields and behavior |
| --- | --- |
| add-task | Standard fields plus optional afterId in the same list, parent and scope |
| rename-task | id, title. Preserves other task attributes |
| set-reminder | id, date, minute. Stores one local reminder per task |
| clear-reminder | id. Leaves the task schedule and all other reminders intact |
| set-repeat | id, repeat. Daily, weekly or monthly requires a due date or schedule. Use none to clear |
| quick-schedule | id, preset. Use tomorrow, day-after or week for next Monday at 7 AM in the workspace zone. Keep the existing duration or default to 30 minutes |
| schedule | id, schedule. Timed moves retain duration. Pass intent=edit for a deliberate duration change. All-day schedules have null start and duration |
| save-hold | id, title, schedule. Without intent, create or update by scoped ID as in the kit. Use intent=edit or intent=move to require an existing hold. Moves retain title and duration |
| remove-hold | id of an existing hold on this board |

The full R2 state includes holds and optional per-task reminder objects. Reminder times and
hold dates are workspace wall-clock values. Calendar holds are timed entries independent
of tasks. Task search and the dashboard schedule stay task-only. Schedules remain on
the original task. Completion creates at most one successor and carries the actor's star
without copying reminder metadata. Soft-removed tasks and hidden descendants keep their
stored history and cannot be opened or edited. No reminder delivery is scheduled.

### Verification and limits

From the tools directory run `node test/tcR2Operations.mjs`. All new operations were exercised
through loopback HTTP against synthetic MariaDB 10.11.19. Tests included:

- Anchored additions, parent and list constraints, exact task open, multi-term search,
  selected reminder removal, repeat rules, leap-day recurrence and repeated completion.
- Timed moves, duration editing, overnight continuation, all-day conversion, next Monday,
  independent holds and reopening with a fresh API instance and authenticated session.
- Two users and two workspaces, colliding local IDs, read-only sessions, CSRF, binding
  isolation, hidden descendants and denied writes rolled back before commit.
- Concurrent requests with one expected revision produced one save and one HTTP 409.
  Existing team responses and the non-feature schema and data inventory stayed unchanged.

P3 adds no schema objects. The two P2 tables were installed only in the disposable fixtures.
Switching R2 off keeps these rows intact and returns to the original API behavior.
Real employee mapping, the R2 interface, device acceptance and rollout remain pending.
The UI integration must specify edit intent for explicit duration changes and move intent
for hold drags. No additional host authentication or production change is authorized here.
