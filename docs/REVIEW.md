# Tasks and Calendar 1.44 | shared iTech access

**Enabled for everyone with iTech access.** One team board and calendar are shared. No additional sign-in or role selection is required. The local app uses the approved XAMPP development database `itech_service` on `127.0.0.1:3306`. No public deployment or production change was made.

## Source and boundaries

The source is the portable ZIP `Tasks-Calendar-1.44-Integration.zip`, SHA-256 `3af1460442760293717098bc1e7738ce10903e6536632fe0aa83f28ac769f09d`. The module files were checked against its manifest. The review reuses the supplied ES module, reducer and model tests. Its SQLite definition is reference material only. No demo data, standalone dashboard or other application files were imported.

The ZIP README specifies user lists, fixed S for open stars, one level of subtasks, Work and Personal labels, priorities, notes, due dates, schedules, manual ordering, soft removal and daily, weekly or monthly recurrence. Completion in S updates the source item. Completed stays in the original list without a seven-day cutoff. A first completion creates at most one successor, carrying the completing member's star. Search covers visible module tasks and their lists and can jump to an exact completed task. Calendar shows open scheduled tasks in one or three days, on a 30-minute grid. A due date alone has no calendar entry. Timed moves preserve duration. Dropping onto All day deliberately clears time and duration. Continuing past midnight splits the display only.

The README excludes other dashboard features, messaging, external events and holds, provider sync, push, reminders, scheduled recurrence jobs, widgets and UI recovery of deleted tasks. Those exclusions remain. Adaptations include scoped server persistence, server-generated successor IDs, current authorization on search and open, read-only controls, same-origin API calls, React lifecycle cleanup and a separate stylesheet in the shadow root.

## Host integration

- The inspected source uses React 19, Vite 8, hash navigation in `frontend/src/App.jsx`, and a shared `Sidebar.jsx` for desktop and drawer navigation. No client browser support list or authoritative business time zone was found.
- Express 5 uses mysql2. The host has a `backend/schema.sql` bootstrap and procedural changes in `backend/setup.js`. No versioned migration runner was found. Staging built the baseline from the schema file only. The setup script was never run. The baseline represents the supplied source, without live schema drift.
- The local server remains loopback-only. Shared sessions do not identify individual employees.
- [App](../frontend/src/App.jsx) recognizes `#tasks`, `#calendar` and `#tasks/<id>`. [Sidebar](../frontend/src/Sidebar.jsx) contains Tasks and Calendar entries for desktop and mobile. The module loads when opened.
- [Express](../backend/server.js) enables the team adapter by default. The router still requires an explicit true policy from its caller. The former hard-coded identity hold was removed. An explicit `TC_ENABLED=false` disables both routes and UI without data deletion. No other feature needs this option.

## Contract and permissions

[Team access](../backend/tc/team.mjs) uses server-owned, opaque workspace and board references per installation. Everyone admitted to the app can read, edit, complete and remove team tasks, including items labeled Personal. Work and Personal are display labels. Separate browser sessions get distinct actor IDs, private stars and CSRF tokens. Session membership is held in process memory and expires after 24 hours of inactivity or a server restart. The corresponding stars are not recovered by a new session. No role-based restrictions or individual attribution are provided. Reload or reopen the page to pick up other sessions’ changes.

| Same-origin route | Requirement and response |
| --- | --- |
| GET `/api/tc/availability` | Active member with `tc:read`. Returns binding, CSRF token, zone and write capability. |
| GET `/api/tc/state` | Read permission and current binding. Returns the member's visible board and revision. |
| GET `/api/tc/search?q=…` | Same scope. Up to 100 matching task references from that board only. |
| GET `/api/tc/tasks/:id` | Rechecks the exact task and parent against current access before returning the filtered board for a jump. |
| POST `/api/tc/state` | Read and `tc:write`, current binding, exact Origin, CSRF token and JSON. Applies one allowed action with an expected revision. |

Every bound request sends `X-TC-Binding`. Writes also send `X-CSRF-Token`. The server rejects cross-site fetch metadata, unexpected identity fields, unauthorized targets, invalid parent/list combinations, invalid schedule transitions and caller-selected star actors or successor IDs. Responses use no-store. Writes take the board lock, check the revision, persist the change and recheck access inside a transaction. A conflict returns 409 and the UI refreshes without replay. Limits are 64 KiB per write, 180 requests per binding per minute per process, 100 current lists and 2,000 current tasks per board.

Completed tasks and current subtasks count toward the limit and keep their list in use. Deleted tasks and subtasks hidden by a removed parent are retained outside the current board. Removing an empty list sets the high bit of its unsigned `position` (2³¹ plus its former position). This preserves the list's identity, name, task links and history without a schema change. Active list positions are 0–99. Archived IDs stay reserved, and a new list can reuse the name with a new ID. Use the updated store for reads and writes because older releases do not recognize the archive marker.

## Schema diff and rollback preview

The synthesized application schema had `customers`, `tickets` and `service_reports` before and after. All three table definitions, keys, rows and the existing report-to-ticket relation compared equal. No view, trigger, routine or event was added. Only these five InnoDB tables are new in the test database.

| New table | Key and purpose | Runtime grants |
| --- | --- | --- |
| `tc_schema` | Version key and definition fingerprint | None |
| `tc_revisions` | Workspace and board owner, shared revision | SELECT, INSERT, UPDATE |
| `tc_lists` | Owner pair and list ID, name and position | SELECT, INSERT, UPDATE, DELETE |
| `tc_tasks` | Owner pair and task ID, list, position and JSON details | SELECT, INSERT, UPDATE |
| `tc_stars` | Workspace, board owner, task ID and session actor | SELECT, INSERT, DELETE |

The composite foreign keys `tc_list_owner`, `tc_task_list` and `tc_star_task` and their indexes are internal. Calendar schedules are stored in `tc_tasks.details` with the task. The local team account can access only the four runtime tables in the grant matrix. The existing host account was left unchanged.

1. Review [the SQL](../backend/tc/001.sql) and [the guarded migration](../backend/tc/migration.mjs). The [local setup](../backend/tc/setup-local.mjs) is explicit. It ran against the approved development instance only. The five tables were created, a rerun reported unchanged, and the original table definitions, records and trigger fingerprint matched. The temporary app contained no tasks, lists or schedules at cutover. No setup is run during normal startup.
2. With explicit staging opt-in, the migration takes a database-specific advisory lock and checks table, view, trigger, event, routine, index and constraint names. A fresh namespace gets five definitions and one ownership/version row. An identical owned schema is a no-op. A collision, partial application or mismatched signature stops the run. MariaDB DDL can commit independently. Inspect any partial result before repair. No automatic dropping or adoption.
3. Roll back by disabling the switch and withdrawing the extension or its grants. Verify the routes are unavailable, navigation is gone and rows remain. No destructive rollback is included. Physical retirement would need separate retention, backup and deletion approval.

## Verification and support matrix

The current integrated application passed a two-session test for team reads, edits, calendar visibility, private stars, session binding, invalid CSRF and revision conflicts. Two fresh Chrome sessions also opened the running app, shared and removed an empty test list and opened Calendar. The proxy was tested with synthetic keys and a mock backend. No external requests were made.

### Disposable test coverage

Full interaction checks ran with synthetic users on the same application build, using a separate test resolver for isolation and revocation scenarios. The real team adapter was exercised separately.

| Platform | Evidence | Outcome |
| --- | --- | --- |
| Windows, Node 26.15.0, MariaDB 10.11.19 | Actual local runtime and new data directory, separate test principals, two Vite builds and loopback Express | Passed |
| Chrome 159.0.8154.110 | Installed browser, automated headless at 1440 × 960 | Passed |
| Edge 159.0.4402.55 | Installed browser, automated headless at 1440 × 960 | Passed |
| Touch, 390 × 844 | Emulated viewport and touch events in both Chromium browsers | Passed |
| iOS Safari, Android hardware, physical touchscreens, Firefox, WebKit, other versions | No physical or independent engine verification | Unverified |
| Real login, deployed proxy, client database, client browser policy | Outside this review | Untested |

- Host regression checks compared builds with and without the feature API. They verified existing navigation, synthetic customer import, ticket creation, completion with feedback, report saving and matching API results before and after enablement. The test database inventory outside the feature namespace was unchanged.
- Migration checks covered disabled and invalid switch values, a pre-existing collision, clean creation, reruns before and after feature data, no writes on initial reads, reciprocal database grant denial, off/on/off in the API and UI, and preserved rows after disablement.
- Authorization checks used two principals in one workspace and the first principal in a second workspace. Tests covered anonymous and read-only requests, spoofed actor and identity fields, mismatched session bindings, wrong or missing CSRF and Origin, cross-site metadata, unauthorized search, open, star, completion, move, reorder, scheduling, removal and parenting. They also covered parent moves, hidden children, a stale search result after revocation and rollback on revocation during a write.
- Interaction checks covered form creation and editing, S completion into the source Completed section, search with matching titles in different lists, exact completed-task jump and reload, stale revision refresh, duplicate IDs, concurrent completion and retries, one monthly successor, due-only versus all-day versus timed, duration preservation, keyboard moves and drag across midnight. The browser showed two segments with one stored task. Touch emulation verified the drawer, stationary hold on the reorder grip and label swiping that scrolls without changing revision.
- The staging zone is `Asia/Kolkata`. Tests covered local midnight, a leap date, New York spring-forward and fall-back boundaries and next-day recurrence at the same wall time. A schedule stores a date, local start minute and wall-clock duration. It does not encode an absolute instant, choose between repeated hours or reject a nonexistent local time. A zone policy is needed before any conversion or cross-zone sharing.

### Local startup and isolated testing

From `tools/`, `npm.cmd start` serves the app at `http://127.0.0.1:5173` using the persistent XAMPP database and the settings in `backend/.env`. The frontend proxies to a separate loopback API port. See the [startup notes](../backend/README.md). The `npm.cmd test` suite still runs in disposable staging with synthetic data.

## Changed-file manifest

Application paths are relative to the project root. Tests and review tooling stay under `tools/`. The duplicate staging overlay and source transforms have been retired.

| Files | Purpose |
| --- | --- |
| `docs/REVIEW.md`, `.gitignore`, `package.json`, `package-lock.json` | Review, exclusions and test tooling |
| `frontend/src/App.jsx`, `frontend/src/Sidebar.jsx`, `backend/server.js` | Gated entry points in the existing application |
| `backend/tc/team.mjs` | Team membership and session handling |
| `frontend/src/tc/Feature.jsx`, `adapter.js` | React gate, navigation lifecycle, same-origin adapter |
| `frontend/src/tc/index.mjs`, `module.css` | Adapted portable module and isolated styles |
| `shared/tc/model.mjs`, `model.test.mjs` | Shared task behavior and adapted supplied tests |
| `backend/tc/001.sql`, `migration.mjs`, `setup-local.mjs`, `backend/package.json`, `backend/README.md` | Schema, guarded local setup and startup instructions |
| `backend/tc/routes.mjs`, `policy.mjs`, `store.mjs` | Access, validation, scoped queries and transactions |
| `tools/local.mjs`, `tools/test/` | Local launcher and isolation, team, zone and browser tests |

## Decisions pending review

**No public rollout is approved.** The local launcher uses the restricted team pool on the approved development database. Its credentials are kept in the Git-ignored backend environment file. Review the proxy, origins, coverage, retention and backup policy before any deployment.
