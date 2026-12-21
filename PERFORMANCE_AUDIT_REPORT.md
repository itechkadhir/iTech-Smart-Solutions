# iTech performance audit

**19 December 2026 · Local development checkout · Analysis only**

Scope covers the current working tree, including uncommitted changes, the local iTech application, and isolated in-memory experiments. Paths below are relative to the project root. Line numbers refer to the inspected working tree. No source, schema, service settings, indexes, or business records were changed. The only deliverable is this report.

[Baseline](#4-current-performance-baseline) · [Ranked findings](#5-top-10-performance-bottlenecks) · [SQL and plans](#10-database-performance-findings) · [Workflows](#13-page-by-page-performance-analysis) · [Roadmap](#17-prioritized-action-plan) · [Measurement plan](#19-before-and-after-measurement-plan) · [Limitations](#20-missing-evidence-and-analysis-limitations)

## 1. Executive Summary

**Investigate the delivery path first.** The browser on port 5173 is running a development server. A fresh Dashboard navigation transferred **9,011,654 bytes** across 60 browser resource entries. Two development modules accounted for 7,850,101 bytes. Meanwhile, direct loopback GETs for tickets and customers finished in **6.02 ms and 3.91 ms at p95**. These observations point to avoidable browser and network work on this path. They do **not** establish what a remote user receives.

**There is no single demonstrated explanation for every reported slowdown.** The current database is small. No local multi-second database stall, lock wait, or production timeout was reproduced. No production site was contacted. The most important distinction for the next investigation is whether affected users open the development UI, the published static build, or another client, and which operation is slow.

**Three findings worth acting on now**

1. A Calendar search result triggered three consecutive board reads after selection. A customer selection downloaded the directory twice. These sequences survived a production-mode build. Remove duplicate work before adding infrastructure.
2. Ticket expansion and task rendering are capable of blocking the UI. At 1,500 synthetic rows the median longest main-thread task was **701 ms** when expanding ticket history and **321 ms** when opening a task list. The inspected local database has only three tickets and zero tasks. These measurements demonstrate growth risks. They do not explain delays on a small local board.
3. Excel imports issue a database write per attempted new customer. A valid-sized synthetic import also produced a lookup statement larger than the configured database packet limit. Address query sizing and duplicate semantics together.

**Decision.** First capture the affected path, establish a production-mode baseline, and address redundant fetching. Prioritize bounded rendering and import safety next. There is no evidence for buying hardware, raising database connection limits, replacing the framework, deleting old tables, or adding a distributed cache now. No P0 incident was proved. See §§17–20 for priorities and evidence still needed.

## 2. Application Architecture

### Components and trust boundaries

```mermaid
flowchart LR
  B["Browser · React portal · hash navigation"]
  V["Local Vite development server · 5173"]
  W["Configured Cloudflare Worker"]
  S["Static assets · frontend/dist"]
  P["VPC service binding · configured backend 3001"]
  E["Node / Express · loopback"]
  H["Host mysql2 pool · 5"]
  T["Tasks mysql2 pool · 5 when configured"]
  M[("MariaDB · itech_service")]
  UI["Browser-only Excel parsing and PDF generation"]
  B -->|"local"| V
  V -->|"/api · private port"| E
  B -.->|"configured hosted path"| W
  W -->|"non-API"| S
  W -.->|"authorized JSON"| P
  P -.-> E
  E --> H
  E --> T
  H -->|"customers · tickets · service_reports"| M
  T -->|"tc_lists · tc_tasks · tc_stars · tc_revisions"| M
  B --> UI
```

Solid local flow was observed. Dashed hosted routing is inferred from configuration. The drawing groups two possible Express instances by role. Port 9537 was the running private API during this audit. A separate listener existed on 3001. Its identity, traffic, schema and deployment were not tested or assumed to match the private process.

### Typical request and critical path

```mermaid
sequenceDiagram
  participant U as User
  participant B as React / browser
  participant G as Vite proxy or hosted Worker
  participant E as Express
  participant D as MariaDB
  U->>B: Open Dashboard
  opt Private-link entry on hosted path
    B->>G: POST /api/session
    G-->>B: Session cookie or rejection
  end
  par Always mounted ticket view
    B->>G: GET /api/tickets
    G->>E: Forward allowed request
    E->>D: SELECT full tickets ordered by creation
    D-->>E: Rows
    E-->>G: Map dates, serialize JSON
    G-->>B: No-store JSON
    B->>B: Parse, convert dates, group and sort, mount hidden ticket UI
  and Team availability
    B->>G: GET /api/tc/availability
    G->>E: Request session policy
    E-->>B: Policy and session via gateway
  end
  U->>B: Open Calendar
  B->>B: Import module and mount shadow root
  B->>G: GET /api/tc/state with binding
  G->>E: Validate origin, session and permission
  E->>D: Acquire connection and read consistent board
  D-->>E: Revision, lists, tasks and actor stars
  E->>E: Recheck access, commit and filter
  E-->>B: Board JSON via gateway
  B->>B: Calculate segments and render grid
```

The hash itself is client-side. The local launcher uses a dynamic private backend port and a same-origin Vite proxy. The normal standalone Vite configuration uses the local API target from the frontend environment. Hosted static requests go through the assets binding. The Worker validates link sessions, restricts routes and forwards JSON to a fixed service. The health endpoint is a special case. There is no evidence of a third-party network call during report generation or spreadsheet parsing.

## 3. Technology Stack

| Layer | Observed implementation | Evidence |
|---|---|---|
| Client | React and React DOM 19.3.1, Vite 8.4.2, React plugin 6.3.1, JavaScript, CSS, Lucide React 1.90.0, bundled Inter and Noto Serif | `frontend/package.json`, `frontend/package-lock.json`, `frontend/src/main.jsx:1–31`, `frontend/src/index.css:1–3` |
| Routing and state | Hash changes and browser history, React state and effects, uncontrolled form elements, per-mount fetch hook. Task module uses an imperative shadow DOM and shared reducer. | `frontend/src/App.jsx:11–19,73–110,160–171`, `frontend/src/useRecords.js:64–112`, `frontend/src/tc/index.mjs:134–212` |
| Documents | SheetJS xlsx 0.20.3 and pdfmake 0.3.16 load dynamically, local fonts and logo | `frontend/src/customerWorkbook.js:120–137`, `frontend/src/ServiceReport.jsx:140–172`, `frontend/src/reportPdf.js:1–17` |
| API | Node 26.15.0 in the audit shell, Express 5.3.0, mysql2 3.26.6, native fetch and JSON. Project README recommends Node 24. | `backend/package-lock.json`, `backend/server.js:1–52,366–376`, `backend/README.md` |
| Persistence | XAMPP MariaDB 10.11.19 on local loopback, raw parameterized queries, no ORM. Manual bootstrap and explicit guarded team migration. | `backend/schema.sql`, `backend/setup.js`, `backend/tc/001.sql`, `backend/tc/migration.mjs`, `backend/tc/setup-local.mjs` |
| Access | Local API loopback and host/origin checks. Configured hosted private link and cookie, no employee sign-in. Shared board, actor-specific stars, binding, CSRF, permission checks, rate limit, revision control. | `frontend/worker.js:11–37,54–94,98–118`, `backend/server.js:14–40`, `backend/tc/team.mjs:9–49`, `backend/tc/routes.mjs:15–93` |
| Delivery | Vite development modules locally. Configured static site, Worker and VPC binding remotely. Local state holds the theme. API responses are no-store. No application data cache shared across directory consumers. | `frontend/vite.config.js:4–12`, `tc-review/local.mjs:12–77`, `frontend/wrangler.jsonc`, `frontend/src/ThemePicker.jsx:18` |
| Background work | No job queue, scheduled provider sync, push notifications, application WebSocket or cron path found. Vite development HMR is separate. Recurrence executes on completion. Availability uses a timer and focus listener. | `shared/tc/model.mjs:249–279`, `frontend/src/tc/Feature.jsx:7–40` |

## 4. Current Performance Baseline

### 4.1 Conditions and evidence classes

- **Observed local.** Windows 11 Pro, Core i5-1145G7, eight logical processors, about 15.7 GiB visible RAM and 3.8 GiB free at one snapshot. Chrome 159.0.8154.110 headless through Playwright Core 1.66.0, 1440 × 960, Asia/Kolkata. No network or CPU throttling. One active scripted client, no parallel load generation.
- **Local database.** 31 customers, 3 tickets, 0 service reports, 1 board revision, 1 list, 0 tasks and 0 stars at sampling. Counts and EXPLAIN used existing restricted accounts, read-only transactions, and no customer values in the results reported here. No ANALYZE, schema change or write benchmark.
- **Synthetic browser.** Current source built in memory with Vite, React plugin, `write:false`, configuration and environment loading disabled, API fixed to same origin. Static and fixture responses served from memory on a separate ephemeral loopback port, no compression, one-hour immutable hashed assets, no-store API. No host sign-in, proxy, tunnel or real database. Browser dialogs, imports and PDF tests used synthetic input. The optimized bundle is not a measurement of the published site.
- **Synthetic backend.** The actual board function and shared search reducer were imported unchanged. An in-memory mysql2-shaped stub supplied rows, counted commands and accepted simulated writes. No SQL left the process. Timings include JS processing and serialization, exclude network, database execution, pool waits and real locks.
- **Inferred.** Complexity, capacity projections and proposals below are labeled separately. Priority reflects scope and likely repetition, not measured user traffic.

### 4.2 Local SQL and API observations

25 sequential samples per row. First sample included in the mean. Nearest-rank percentiles. With 25 observations p99 equals maximum and is not a reliable tail estimate. SQL used one already-connected driver in a read-only transaction with 25 ms spacing. HTTP used Node fetch with default connection reuse, 85 ms spacing, a 4.5 s probe deadline and full body consumption. The first call can include connection cost. No server restart, buffer flush or DNS manipulation. Values in ms.

| Layer and operation | First | Mean | p50 | p95 | p99 | Headers p50 | Body bytes |
|---|---:|---:|---:|---:|---:|---:|---:|
| SQL customers by serial | 2.08 | 1.39 | 1.36 | 2.08 | 2.41 | — | — |
| SQL tickets by creation | 1.92 | 0.95 | 0.85 | 1.27 | 1.92 | — | — |
| SQL customer history, one existing serial | 1.85 | 1.23 | 1.27 | 1.58 | 1.85 | — | — |
| Express direct GET tickets | 6.77 | 3.44 | 3.22 | 6.02 | 6.77 | 2.93 | 1,749 |
| Express direct GET customers | 2.87 | 2.65 | 2.50 | 3.91 | 4.12 | 2.34 | 9,716 |
| Via Vite GET tickets | 6.52 | 5.60 | 5.03 | 7.47 | 15.68 | 5.16 | 1,749 |
| Via Vite GET customers | 5.49 | 5.30 | 5.39 | 6.74 | 6.94 | 5.26 | 9,716 |
| Via Vite GET team state | 11.80 | 7.38 | 6.79 | 10.02 | 11.80 | 6.67 | 105 |

SQL numbers include driver round trips and row decoding. Headers measure fetch resolution, not a packet capture. Separately sampled percentiles must not be subtracted to infer exact Express CPU or proxy overhead. No HTTP errors in 125 timed responses. All five HTTP series observed `no-store` and no Content-Encoding. The deliberately paced client offered roughly 11 reads/s during sampling. Maximum throughput was not tested. One policy bootstrap preceded the team reads.

### 4.3 Browser navigation

Five fresh contexts and one reload per context for each environment. Browser cold means fresh HTTP cache, with an already running server and browser process. Warm means same-tab reload. No production cold-start figures. Observations sampled after the heading appeared and an additional 450–550 ms. LCP is the last observed candidate in that window. FCP and that LCP matched in these samples. Overview time is a MutationObserver seeing the heading in rendered text, not proof the final chart painted.

| Dashboard path | Document TTFB p50 | LCP mean / p50 / max | Overview mean / p50 | Max early CLS | Resource entries incl. document | Transfer bytes | Median observed blocking |
|---|---:|---:|---:|---:|---:|---:|---:|
| Local Vite fresh | 6 | 339 / 316 / 388 | 396 / 373 | 0.00003 | 60 | 9,011,654 | 33 ms |
| Local Vite reload | 7 | 176 / 176 / 188 | 193 / 188 | 0 | 60 | 17,498 | 3 ms |
| Optimized synthetic fresh, 3 tickets | 3 | 156 / 144 / 192 | 184 / 176 | 0.00003 | 8 | 389,277 | 0 ms |
| Optimized synthetic reload | 2 | 50 / 52 / 60 | 56 / 56 | 0 | 8 | 4,382 | 0 ms |

Transfer sizes include browser accounting for headers. Entries include cache hits and two mark requests in the optimized trace. These counts are not origin-hit counts. Blocking is the sum of the portions of observed long tasks exceeding 50 ms during the window, not Lighthouse TBT. A short visit does not establish field INP or full-session CLS. Local first-render script resources numbered 53 in a traced run. Chrome reported 4,717,796 bytes for Lucide, 3,132,305 for React DOM client, 224,415 for Vite client, 135,602 for React and 119,269 for React Refresh. These are development modules.

### 4.4 Interaction experiments

Action windows include automation dispatch, selector waits when indicated, and two animation frames. Long tasks and Event Timing entries were observed separately. Event duration is the largest qualifying interaction event in the window, not an INP percentile. At 1,500 records the first run used a mixed navigation path and four repetitions started directly on Tickets or Tasks. Use these as reproduction data, not controlled comparisons between implementations.

| Synthetic operation | Samples | Observed wall time | Longest main-thread task | Further evidence |
|---|---:|---:|---:|---|
| Show all 500 tickets | 1 | 282 ms | 212 ms | 15,348 document elements, 240 ms interaction event |
| Show all 1,500 tickets | 5 | mean 838 ms, median 800, range 731–981 | median 701 ms | 45,348 elements, median max event 728 ms |
| Navigate back to Dashboard with 1,500 expanded | 5 | median 378 ms | 287–315 ms in four direct-entry repetitions | 45,348 elements remained, first mixed run 233 ms long task |
| Open list of 500 tasks | 1 | 256 ms | 161 ms | 5,523 shadow elements |
| Open list of 1,500 tasks | 5 | mean 406 ms, median 433, range 316–485 | median 321 ms | 16,523 shadow elements, median max event 344 ms |
| Star click with same-sized mock response, 1,500 tasks | 4 | 298–397 ms | 154–208 ms | Whole list rebuilt even with unchanged mock state. No persistence tested. |
| Type seven characters, 5,000 customers | 2 | 428 / 433 ms incl. 40 ms deliberate key spacing | no ≥50 ms task | 24 / 40 ms max interaction events. No evidence of a severe typing freeze here. |
| Select 5,000-row, six-column XLSX and reach preview | 2 | 347 / 374 ms | 101 / 120 ms | 1,251,077 input bytes, 96 / 102 ms summed excess. No import submission. |
| First Save PDF through download notification | 1 | 342 ms | 209 ms | Synthetic report PUT, first chunk and generation included. No physical printer or real save. |
| Calendar result click to highlighted task | 1 | 362 ms | no ≥50 ms task | Mock 80 ms delay per API request. Three serial board reads measured below. |

The 1,500-ticket JSON fixture was 775,564 bytes vs 1,525 for three. The 5,000-customer fixture was 996,674 bytes. The 1,500-task state was 411,850 bytes. Synthetic ticket dates were shuffled, tasks were open top-level items in one work list, titles and notes were short. Results depend on row shape, text length, layout and hardware. The large synthetic Dashboard still reached the overview in 172 ms in one run. Data growth alone did not reproduce a slow initial Dashboard on loopback.

## 5. Top 10 Performance Bottlenecks

The table ranks demonstrated mechanisms by practical priority. **Confirmed** means an operation was observed, measured or proved by an execution path. It does not attribute an unobserved remote incident to that operation. H = high severity, M = medium, L = low. Effort S is a localized change, M crosses a component boundary or needs workflow tests, L changes a contract or data access pattern. Confidence is in the mechanism. None met the evidence threshold for a current critical outage.

| ID | Severity | Module | File | Line | Root Cause | User Impact | Recommended Fix | Effort | Confidence |
|---|---|---|---|---|---|---|---|---|---|
| F01 | H local | Delivery | `tc-review/local.mjs` | 64–77 | Development module server used interactively | Large first transfer and startup cost | Compare optimized static assets behind same local API | S | Confirmed, high |
| F02 | H | Calendar search | `frontend/src/tc/index.mjs`, `frontend/src/tc/Feature.jsx` | 185–198,834 / 53–82 | Jump opens task, remount fetches state and opens again | Three successive waits | One authorized route load | M | Confirmed, high |
| F03 | H at volume | Ticket history | `frontend/src/TicketList.jsx`, `frontend/src/App.jsx` | 71–93 / 53–65,169–171 | Show-all and retained inactive trees | Input and navigation stall | Bound visible window, preserve state, skip hidden work | M | Confirmed, high |
| F04 | H at volume | Tasks | `frontend/src/tc/index.mjs` | 602–625,767–834 | Pairwise row traversal and DOM rebuild | Long task on open and save | Index relations, patch changed rows and bound DOM | L | Confirmed, high |
| F05 | M | Customer selection | `frontend/src/CustomerMatches.jsx`, `frontend/src/CustomerPicker.jsx` | 61–63 / 6–8 | Independent directory readers | Second full download on selection | Share the in-flight result and snapshot | S–M | Confirmed, high |
| F06 | M now, H at volume | Portal lists | `backend/server.js`, `frontend/src/App.jsx` | 182–184,228–230 / 18–20,160–171 | Unbounded lists independent of visible page | Avoidable bytes and repeated filtering | Route-aware reads, paged summaries and details | L | Confirmed, high |
| F07 | H at volume | Import | `backend/server.js` | 305–345 | Two large IN lists and serial insert attempts | Packet failure risk, long transaction | Byte-budgeted lookup and safe batch insertion | M–L | Confirmed shape and size, high |
| F08 | H at volume | Shared board | `backend/tc/store.mjs` | 4–31,34–75,78–110 | Full snapshots, lock and sequential reordering writes | Shared edit latency and conflicts | Separate read projections and batch changed positions | L | Confirmed commands, high |
| F09 | M | Excel and PDF | `frontend/src/customerWorkbook.js`, `frontend/src/ServiceReport.jsx` | 120–174 / 140–176 | Client document processing in interaction path | Temporary main-thread blocking | Profile substeps, isolate CPU work | M | Confirmed windows, medium attribution |
| F10 | L now, H at scale | Availability | `frontend/src/tc/Feature.jsx`, `backend/tc/team.mjs` | 7–40 / 16–49 | Per-tab timer and process-local sessions | Idle traffic, admission ceiling, cross-instance misses | Visibility-aware checks and measured session plan | M | Confirmed mechanism, high |

## 6. Confirmed Root Causes

The evidence supports three different types of cost. **Transport** explains redundant bytes and serial waits in F01, F02, F05 and F06. **Browser execution** explains the measured long tasks in F03, F04 and F09. **Database command amplification** in F07 and F08 is demonstrable without risky writes. F10 is an ongoing fixed cost whose scale depends on active tabs. These causes are independent. For example, accelerating SQL cannot remove rendering of 45,348 elements or eliminate repeated API requests.

The strongest local finding is the difference between browser startup work and the few milliseconds spent reading small lists. For feedback from remote users, collect the exact route, operation and deployment first. A user waiting for a search result, a PDF, and the first dashboard paint sees three different paths.

## 7. Suspected Root Causes

No suspected item below warrants an immediate configuration change.

| Hypothesis | Evidence for and against | What would settle it |
|---|---|---|
| S01 · High potential · hosted transit or unhealthy local origin | `frontend/worker.js:39–51,54–94` forwards to a fixed service with deadlines. Local clients use a different port. No remote timings available. | Split browser, edge, tunnel, origin queue, SQL and response timings for the same anonymous trace. Compare private and hosted percentiles. |
| S02 · Medium · database pressure or queueing | `backend/server.js:9–12,24–35` has two pools of five. Imports and moves pin one connection. Local peak connections were seven globally and there were zero row-lock waits. | Collect pool acquisition p95, checked-out counts, lock wait depth, storage latency and per-statement digest over a busy interval. |
| S03 · Medium · inefficient history lookup on real legacy data | `backend/server.js:285–302` shows a scan and sort. Only three tickets were present. Single-serial SQL p95 1.58 ms. | Measure common, large and unmatched customers at realistic cardinalities. Compare plans with equivalent ID and legacy branches. |
| S04 · Medium · poor low-end device responsiveness | CSS blur on dialogs in `frontend/src/NewTicket.css:23` and `frontend/src/TicketHistory.css:18`, repeated date formatting, workbook parsing and many event handlers are candidates. No device traces isolating blur or formatting. | Device trace with paint flashing, JS flame chart and controlled one-variable trials. Do not remove visual affordances without evidence. |
| S05 · Low confidence · retained heap or resource leak | Explicit cleanup exists. The small heap rise during a short idle interval proves nothing about retention. | Repeat 50 open/close cycles in a synthetic profile, compare post-GC retained nodes, detached roots, abort controllers and dialogs. |
| S06 · Medium · network/packet timeouts for imports | SQL byte limit crossing demonstrated in §10. Worker timeout is 30 seconds. No actual timeout observed. | Log only import counts, formatted byte counts, phase durations and status codes. Test allowed extrema in disposable staging. |

## 8. Frontend Performance Findings

### F01 · Initial delivery and development-only lifecycle work

`tc-review/local.mjs:64–77` uses `vite = await createServer({ ... })` and `await vite.listen()`. `frontend/src/main.jsx:11–31` optionally waits for the private session, then renders in StrictMode. `frontend/src/useRecords.js:70–86` starts a fetch and aborts it on effect cleanup. Each of ten dashboard visits in development initiated two ticket requests plus one availability request. One separate trace confirmed a failed/aborted ticket request and one HTTP 200. This does **not** prove two completed SQL executions. Built-mode synthetic starts consistently made one ticket request and one availability request. Keep StrictMode for development.

Current in-memory build output, in bytes. Gzip is a local size estimate from Node gzip, not a response header or actual deployed transfer.

| Asset | Raw | Gzip estimate | Request point |
|---|---:|---:|---|
| React entry | 300,304 | 92,233 | Initial |
| Main CSS | 35,323 | 7,728 | Initial |
| HTML | 784 | 458 | Document |
| Task module | 18,760 | 7,178 | Feature mount |
| Shadow stylesheet | 3,269 | 1,261 | Feature mount |
| Workbook reader | 357,006 | 120,269 | Excel selection |
| PDF renderer, logo and fonts | 1,054,681 | 466,494 | Save PDF or print |

The local Inter Latin font accounted for 48,668 transfer bytes on first load. `frontend/src/index.css:1–3` imports the font and theme. `frontend/index.html` reads theme preference before rendering, then loads the module. One stylesheet and the font contribute to paint. No evidence of a large blocking hero image. The logo is 24,648 bytes before inlining in the lazy PDF module (`frontend/src/reportPdf.js:1–12`). The main React screens are static imports (`frontend/src/App.jsx:1–9`). Feature, spreadsheet and PDF chunks are already split. No runtime dependency was demonstrated unused. No import of `sampleTickets.js` in the UI graph was found. Removing a source file outside the bundle will not fix startup.

Use the same gateway and production-built assets for ordinary local use after approval. Confirm the actual user's asset waterfall first. Avoid charging the PDF cost to every visit or measuring a stale build in `dist`.

### F02 · Calendar result and deep-link lifecycle

`frontend/src/tc/index.mjs:185–198,799–825,834` calls `const board = await adapter.openTask(id)`, then `if (tab === 'calendar') onTab('tasks/' + id)`. In `frontend/src/tc/Feature.jsx:53–82`, the hash changes the effect dependencies and destroys the old instance. Mount awaits `refresh()` and then runs `if (id) await instance.openTask(id)`. The exact-task endpoint already returns the visible board.

Measured, ms from navigation in the 80 ms mock-delay run:

| Request | Start → end | Purpose |
|---|---|---|
| tickets / availability | 140 → 230 / 141 → 230 | Independent startup reads |
| state | 250 → 350 | Initial Calendar |
| search | 647 → 730 | Debounced query |
| exact task | 822 → 914 | Pre-navigation validation |
| state | 924 → 1,014 | Remount |
| same exact task | 1,020 → 1,113 | Highlight on new route |

The click paid three serial board reads, 21 driver commands on an initialized board, excluding search. They cannot be fixed by simply parallelizing requests. Give the destination ownership of one freshly authorized lookup. Direct deep links currently fetch both state and exact task. In-tab Tasks results open once. Preserve exact task ID, expansion of Completed, permission recheck and focus. On a denied result never show stale data or a different item. Debounce already exists at 160 ms. The request-version check discards old results but does not cancel all prior searches.

### F03 · Ticket rows and hidden screens

`HistoryRows` in `frontend/src/TicketList.jsx:71–93` executes `const history = [...rows].sort((a, b) => b.date - a.date)` even before `showAll ? history : history.slice(0, 1)`. Every row creates actions and calls date localization (:7–51). A single click creates the remaining rows. The ticket history dialog also filters and sorts the full dataset and mounts each matching entry (`frontend/src/TicketHistory.jsx:139–151,188`).

`TicketPages` and `App` use HTML `hidden` rather than gating work. React still evaluates both subtrees and retains the DOM. `TicketFilters` rebuilds options for three fields using map, filter, Set and sort even under a collapsed search panel (`ServiceTickets.jsx:20–37,187–231`). Dashboard grouping creates four filtered arrays and completion performs further passes (`tickets.js:1–18,25–43`, `Dashboard.jsx:21–25,137–145`). Pure navigation with a large expanded history left all rows mounted. The measured cost includes React rendering, layout and formatting. No profiler separated each function’s percentage.

Start with a bounded disclosure window or a windowed Show more view, memoize sort and filter options by immutable inputs, and defer inactive trees while preserving draft, search, selected group, expanded state, focus and history. A CSS-only change cannot guarantee less React work.

### F04 · Task list rebuilds and calendar loops

`frontend/src/tc/index.mjs:602–625` performs `shown.some(...)` for children and `shown.filter((x) => x.parentId === t.id)` for each visible parent. For 1,500 top-level tasks, the latter alone visits 2.25 million entries. Completed rows are built even in a closed details control. `render()` at :767–834 calls `app.replaceChildren()` after mutations (:200–217), removing controls and rebuilding handlers. Star lookup uses array membership per row (:419). `shared/tc/model.mjs:80–90` scans for parents and stars. These mechanisms coexist. Long-task time cannot be assigned solely to the nested filter.

Build a parent map and star set once per revision, render only expanded rows, and update keyed rows without destroying unrelated inputs. Calendar filters events for each of 48 slots plus the all-day area per day (:682,749–762). Group segments by day and slot once if a populated-calendar trace warrants it. The drag grip searches the DOM on pointer movement (:61–120,450,551,706). Verify drag target accuracy, one-level children, keyboard movement, touch scroll and 420 ms hold before caching a target list. Calendar with many simultaneous events was not timed.

### F05 and F06 · Customers, searches and route boundaries

- `CustomerDirectory.jsx:15–24,92–104,142–156` downloads all customers, filters hidden history entries, searches locally and initially displays eight. `CustomerPicker.jsx:7,38–40` takes five after matching. `CustomerMatches.jsx:9–15,61–63` also starts at five. These are display limits, not database pagination.
- `ServiceTickets.jsx:216–244,277–284` activates matches on the first nonempty mobile query and opens a prefilled form on selection. `NewTicket.jsx:162` still mounts the picker, which creates another `useRecords('/customers')`. The optimized synthetic trace recorded exactly `customers, customers` from entering digits to the picker becoming ready. The two consumers need the same directory values. Do not pass a filtered five-row slice or hide disabled records outside history.
- Each directory edit, add, delete, disable, restore and completed import can cause a full refresh via `CustomerDirectory.jsx:36–65,169–181`. Navigation unmounts the directory. The hook in `useRecords.js:64–86` has no shared snapshot. Keep one scoped snapshot, explicitly invalidate after changes, and avoid stale serial numbers, duplicate feedback or lost undo.
- `customers.js:1–49` normalizes digits and lowercases fields for each query. Ticket mobile input also filters tickets per change (:130–139). These are local scans, not an HTTP call for every keystroke. Avoid adding a blanket delay to fast local input. When moving filtering server-side, debounce only remote work, abort superseded requests and preserve Indian prefix and partial matches.
- `App.jsx:160–171` always mounts TicketPages. Direct Add Customer, Tasks and Calendar all requested tickets in the synthetic traces. On a direct team link the transient fallback page also resolves to Tickets until policy arrives. Keep a pending state for unresolved routes and avoid starting unrelated list reads. Preserve browser Back/Forward and existing unsaved form state.

### F09 · Workbook and report CPU

`customerWorkbook.js:120–174,185–205` accepts up to 10 MiB, loads the full file into a typed array, dynamically imports SheetJS, calls `read(bytes, {sheetRows: 5021, ...})` and iterates a range of up to 256 columns. The size check on the decoded range follows parsing. A large sparse or multi-sheet file can cost much more than the preview implies. `CustomerImport.jsx:12–15,48–55,79–165` already memoizes sheet and mapping conversion and bounds preview rows. Do not optimize the preview DOM first.

`ServiceReport.jsx:127–176` serially saves a dirty report on non-print actions, imports the renderer on demand and generates a document. Print opens the viewer synchronously to keep the gesture and does not implicitly save. The first PDF interaction had a 209 ms long task. The trace did not isolate module evaluation, font work and layout. Add marks before choosing a worker. Preload the renderer on explicit export intent if network-bound. Offload workbook decoding first if CPU-bound. Retain print gesture, save ordering, conditional GST, signature space, border, layout and terms.

### Lifecycle checks with no demonstrated defect

No unbounded React render loop, automatic full-page navigation between hash routes, confirmed memory leak or persistent application socket was found. `ChoicePicker.jsx:11–33`, `CustomerRow.jsx:25–46`, `ServiceReport.jsx:76–88,129–137`, `App.jsx:80–91` and `tc/Feature.jsx:35–40,78–82` include cleanup. Element-local shadow listeners can be collected when detached unless retained. A single Chrome trace showed 677 nodes and 237 listeners both before and after 15.7 idle seconds. JS heap rose from 9.98 to 10.24 MB, insufficient for a leak diagnosis. That trace recorded about 152 ms script time and 290 ms total renderer task time by readiness. Process CPU utilization is a different metric.

## 9. Backend Performance Findings

### F07 · Import is a single long operation

`backend/server.js:51,100–137,305–345` parses up to 5 MiB of JSON, validates all records and computes deterministic IDs synchronously. `const rows = customers.map(directoryCustomer)` runs before acquiring a connection. `importCustomers` then starts one transaction, reads existing identities, rebuilds hashes for migrated IDs, uses a Set for deduplication and does `await connection.query('INSERT INTO customers SET ?', [row])` inside a loop. Let U be rows attempted after the local duplicate check. A successful import uses **1 + U data statements, U + 3 commands with transaction boundaries**, then the directory issues another SELECT. 5,000 new customers can require **5,003 sequential commands before refresh**. This is write amplification, not an N+1 issue in ordinary list reads.

The loop preserves workbook order, serial behavior, warning handling, duplicate races and rollback. A naive Promise.all on one connection still queues work. Multiple connections would break the atomic import. Prefer byte-budgeted queries and ordered bulk changes on the same transaction with explicit duplicate accounting. Never replace the loop with unconditional ignore-on-warning. See Q4.

### F08 · Board-level critical section

`backend/tc/store.mjs:78–110` starts a repeatable-read transaction even for reads. The initialized path is isolation setting, BEGIN, revision read, list read, task read, star read, access recheck and COMMIT. The access recheck is in memory. A board with no revision takes four driver commands. An initialized read takes **seven**. Actual wire work may include mysql2 prepares on first use. Writes additionally upsert the revision row, lock it with `FOR UPDATE`, compare the expected revision, increment with compare-and-swap and write differences.

A successful initialized mutation takes **9 + W commands**, where W counts list, task and star persistence statements. A plain star toggle changing one flag takes ten. An attempted stale revision reaches the read sequence before the conflict check in the current implementation. The adapter refreshes rather than blindly replaying. A simple successful star update still clones state, validates all tasks and compares JSON for every task. A reorder compares by array position, so moving first to last changes every position. The revision lock is held across these operations. One shared workspace serializes writers on that row even with two pools.

**In-process board profile.** One warmup and 20 measured iterations per case, single process, isolated mock, 165 characters of notes per task, one list, no children or existing stars. All values in ms. Search here includes board loading, filtering a no-match term and serializing results. It excludes the route wrapper. Simulated writes count commands only.

| Tasks | Operation | JS mean / p50 / p95 / max | Commands | Serialized bytes |
|---:|---|---|---:|---:|
| 100 | Search | 0.19 / 0.17 / 0.28 / 0.32 | 7 | 2 |
| 100 | Star | 0.37 / 0.34 / 0.59 / 0.69 | 10 | 33,554 |
| 100 | First to last | 0.46 / 0.42 / 0.61 / 0.80 | 109 | 33,550 |
| 1,000 | Search | 1.79 / 1.69 / 2.31 / 2.37 | 7 | 2 |
| 1,000 | Star | 3.52 / 3.16 / 4.77 / 6.57 | 10 | 336,854 |
| 1,000 | First to last | 4.94 / 4.43 / 7.78 / 7.92 | 1,009 | 336,850 |
| 2,000 | Search | 3.53 / 3.28 / 4.80 / 5.13 | 7 | 2 |
| 2,000 | Star | 6.76 / 6.11 / 10.88 / 12.25 | 10 | 675,854 |
| 2,000 | First to last | 10.32 / 8.57 / 19.10 / 20.08 | 2,009 | 675,850 |

The 2,000-task move loop consumed about 250 ms of process CPU across 21 calls. End-of-batch RSS went from 56 MiB in the initial small search batch to 115 MiB in the final large move batch. Event-loop utilization rounded to 1.00 during the deliberately CPU-only loops. These are **benchmark-process observations**. There were no real database round trips. They do not show server saturation or a leak. At larger boards the command count and lock duration matter more than assuming the JS time is the end-to-end latency.

### Other backend and reliability observations

- Host controllers are in `backend/server.js`. There is no repository framework or separate service hop. Input validation and ticket formatting are synchronous and bounded per row. `formatTicket` spreads each row and slices dates before Express serializes it. `useRecords.js:74–76` then converts those dates to Date instances. Work grows linearly with response size.
- Two configured pools have limits of five, not a connection per request. The team pool falls back to the primary pool if no separate account is configured. Keep separate grants and measure waits before increasing either. Import and board code use rollback and finally-release. There is no evidence of a missing release on the normal error paths.
- `backend/tc/policy.mjs:51–57,62–110` enforces visible records, consistency, recurrence and a 2,000-task / 100-list ceiling. Soft-deleted records still occupy the internal task array and count toward the cap. `shared/tc/model.mjs:148–149` clones the board, updates recurrence on completion and moves related children. Client previews also call the reducer (`tc/index.mjs:353,366,389`). Do not remove server validation to eliminate duplication.
- `backend/server.js:366–376` returns bounded errors, logs a code and performs a single startup health read. Synchronous configuration, migration and bootstrap file I/O is outside normal HTTP handling. No per-request disk upload, application file export on the server, unbounded logging, recursive automatic retry, outbound provider request or worker-pool-heavy crypto was demonstrated.
- No independent server job is necessary for ordinary CRUD. Workbook decoding and document layout are candidates for **browser workers** with current rights retained. A server import queue is a later option only with explicit job identity, durable result, duplicate protection, rollback, progress and a final success boundary. Returning immediate success before commit would change behavior. Do not defer permissions, ticket status, report persistence, recurring successor creation or the revision commit.

## 10. Database Performance Findings

### 10.1 Inventory and plans

The local host tables serving this app are `customers`, `tickets`, and `service_reports`. A legacy `service_calls` table was identified in the earlier development inventory. It is absent from current runtime SQL. It was outside the restricted account performance sample. No evidence links it to latency. Keep any retention decision separate. The team namespace consists of `tc_schema` (migration ownership and signature), `tc_revisions`, `tc_lists`, `tc_tasks`, and `tc_stars`. There is no separate calendar-events table. Schedule data is in task JSON. The current DDL has only internal team foreign keys and the report-to-ticket relationship. No application calls to stored procedures or scheduled SQL were found. The earlier local metadata inventory reported no routines, views, triggers or events. No privileged rescan of those objects or production inventory was performed for this audit.

| Read path | Local read-only EXPLAIN | Interpretation |
|---|---|---|
| Customers ordered by serial | ALL, 31 estimated, filesort | Serial unique index exists. Optimizer chose full read for all columns and rows. |
| Tickets ordered by creation | ALL, 2 estimated, filesort, 3 actual records in table | Only primary ID index. Estimate is not an actual row counter. |
| Customer activity | Customer const via serial, tickets ALL, 2 estimated, where and filesort | Unindexed ID branch plus computed legacy fallback. |
| Import duplicate lookup | PRIMARY range, 31 estimated, where | Representative one-ID/one-name lookup. Actual large IN list plan unknown. |
| Report read | Missing synthetic ID produced an impossible constant-table lookup | ID and report key indexed. No populated-case timing. |
| Scoped lists / tasks | PRIMARY ref on owner prefix, 1 estimated each, filesort | Representative owner-bound SELECTs using synthetic keys. Empty/small table cannot validate an ordering index. |
| Scoped stars | PRIMARY ref, where and covering index, 1 estimated | Actor follows task in key. No proof of meaningful scans at current size. |

Filesort is a sorting strategy, not proof of disk I/O. None of the local plans justifies an index solely on the basis of the word ALL. The next examples are **proposals only**. Use bound values throughout. The table names, columns and existing behavior below were checked against the source. New API shapes and indexes require review and tests.

### Q1 · Ticket list and Dashboard · F03, F06

- **Current.** `backend/server.js:174–185`, `SELECT * FROM tickets ORDER BY createdAt DESC`, followed by client sorting on ticket date. `backend/schema.sql:1–26` has a primary key on ID. The response includes address, issue, feedback and other detail fields even for a count. See plan and 1,749-byte sample above.
- **Candidate.** Separate summary, list and detail reads. The visible primary sort is ticket date, not creation time. Preserve existing tie ordering, filters and customer grouping. Build the first page without a cursor predicate, then apply a stable cursor. Include ID as the final deterministic tie breaker only after verifying the impact on exact ties.

```sql
SELECT id, name, date, createdAt, status, priority, requestType, issue
FROM tickets
WHERE (date, createdAt, id) < (?, ?, ?)
ORDER BY date DESC, createdAt DESC, id DESC
LIMIT ?;

SELECT COUNT(*) AS total,
       COUNT(CASE WHEN status = 'Completed' THEN 1 END) AS completed
FROM tickets
WHERE date >= ? AND date < ?;
```

For history filters, apply the same predicate to counts, list pages and filter-option sources. Derive calendar and fiscal windows in the user's intended zone and bind UTC endpoints. Use a half-open end for inclusive local dates. Fetch full data by ID before editing or generating reports. Avoid one detail call per visible row. Return Dashboard status totals and prior-period counts via conditional aggregates or a single small summary response. Keep all fiscal years available. Never calculate overview totals from a page of results.

- **Index decision.** Trial `tickets(date, createdAt, id)` with the proposed order. If the existing server order must remain independent, consider `(createdAt,id)` instead. Do not add both by default. On MariaDB compare an expanded OR range with row-constructor predicates using EXPLAIN. A secondary index costs writes, storage and cache. Whole-table aggregation can still scan.
- **Verify.** Compare result IDs, stable ties and summary numbers against the original over boundary dates, inserts, edits and filters. Record rows read, p95, bytes and heap. Test history by ID and fallback identity without loading all tickets.

### Q2 · Customer directory, typeahead and refresh · F05, F06

- **Current.** `backend/server.js:228–230` issues `SELECT * FROM customers ORDER BY serial DESC`. Responses are shared in purpose but separately fetched. The first eight or five items are displayed after the full result reaches JavaScript. Local 9,716 bytes, synthetic 5,000 customers about 1 MB.
- **Candidate for unfiltered history.**

```sql
SELECT serial, customer, name, contact, mobile, email, gst
FROM customers
WHERE hiddenFromHistory = 0 AND serial < ?
ORDER BY serial DESC
LIMIT ?;
```

Omit the cursor on the first page. Add fields if a list card requires them. Return details by serial and a matching count when required. The picker must still include customers hidden only from history. Keep substring, normalized Indian number, WhatsApp and name semantics in `customers.js:1–49`. A prefix-only phone index is not an equivalent replacement. For the current dataset a shared client snapshot and precomputed search strings are simpler. If moving search server-side, test exact indexed matches and a bounded fallback that still returns all valid partial matches. Do not silently search only one page.

- **Index decision.** Reuse the unique serial key first. Only trial `(hiddenFromHistory, serial)` if filtered scans skip many hidden rows at scale. No duplicate serial index. More API calls for details are a trade-off.
- **Verify.** Compare displayed fields, partial result sets, leading zeros, undo, paging and newly added records. Check API count and transfer across the match-to-picker flow.

### Q3 · Activity by customer · S03

`backend/server.js:285–302`, GET customer history. The current join uses `ON BINARY t.customer = c.customer OR (t.customer = '' AND ...)` with lowercased name and either mobile or lowercased email. No ticket customer index exists. The browser displays every result (`CustomerHistory.jsx:12–32`). This differs from the client-side `customerKey` grouping for View Tickets.

**Candidate.** Keep exact binary equality and legacy matching. The following outline uses the original predicate for each disjoint branch, with an additional indexable equality prefilter on the ID path only after validating collation equivalence. Test this before adopting it.

```sql
WITH c AS (
  SELECT customer, name, mobile, email FROM customers WHERE serial = ?
)
SELECT id AS reference, date AS occurred, issue AS description, status
FROM (
  SELECT t.id, t.date, t.createdAt, t.issue, t.status
  FROM c JOIN tickets t ON t.customer = c.customer
   AND BINARY t.customer = c.customer
  UNION ALL
  SELECT t.id, t.date, t.createdAt, t.issue, t.status
  FROM c JOIN tickets t ON t.customer = ''
  WHERE NOT (BINARY t.customer = c.customer)
    AND c.name <> '' AND BINARY LOWER(t.name) = LOWER(c.name)
    AND ((c.mobile <> '' AND BINARY t.mobile = c.mobile)
      OR (c.email <> '' AND BINARY LOWER(t.email) = LOWER(c.email)))
) AS activity
ORDER BY date DESC, createdAt DESC, id DESC
LIMIT ?;
```

Add a stable cursor to both branches for later pages. The exclusion prevents double matches. If incompatible collations prevent index use, fetch the single customer first and bind a compatible lookup value with a residual binary check, weighing the extra trip. Evaluate `tickets(customer,date,createdAt,id)` only after plan comparison. This is a wide index with extra write cost. A large legacy blank-ID group may still scan and UNION may materialize. Test ID case, whitespace, empty IDs, missing fields, mixed Unicode, same-name/different contacts, ties and duplicates. Drop the candidate if p95 or examined rows do not improve.

### Q4 · Import preflight and insert loop · F07

`backend/server.js:317–345` reads eight identity fields using `WHERE customer IN (?) OR (customer LIKE 'CUST-%' AND name IN (?))`, then issues `INSERT INTO customers SET ?` per attempted customer. The identity projection is intentional for mapped older records. The configured local `max_allowed_packet` is **1,048,576 bytes**. The following byte experiment used mysql2 formatting only. No large query was sent.

| 5,000 generated IDs and ASCII names | JSON body bytes, names only | Formatted lookup SQL bytes |
|---|---:|---:|
| 15-character names | 135,015 | 240,161 |
| 200-character names | 1,060,015 | 1,165,161 |
| 255-character names | 1,335,015 | 1,440,161 |

The latter two fit the 5 MiB HTTP limit but exceed the database packet setting. The risk is confirmed by size, not an observed failure. More escaping or multibyte characters can change the threshold. A 10 MiB allowable workbook is not a promise that the decoded JSON fits the API limit.

**Candidate** inside the existing transaction, with distinct ID/name batches sized by actual escaped byte length, a safety margin below the packet limit, and deduplicated results:

```sql
SELECT customer, name, contact, mobile, email, address, whatsapp, gst
FROM customers WHERE customer IN (?);

SELECT customer, name, contact, mobile, email, address, whatsapp, gst
FROM customers WHERE customer LIKE 'CUST-%' AND name IN (?);

INSERT INTO customers
  (customer, name, type, contact, mobile, email, address, whatsapp, gst)
VALUES ?;
```

The last placeholder denotes mysql2 text-query array expansion, not a single server prepared placeholder. Read all preflight batches before writing. Preserve hash generation, input order, warning checks, fail-all validation and duplicate counts. Start by chunking the lookup only. For inserts, compare bounded multi-row statements with a duplicate-specific fallback inside a savepoint. Verify auto-increment gaps and races, especially after rollback. Keep the current insert path if serial semantics cannot be preserved. Primary ID is already indexed. Trial `customers(name, customer)` only for a slow legacy branch. Test 1, 100, 1,000 and 5,000 rows, duplicate-heavy input, non-ASCII data, malformed rows and concurrent imports. Count round trips, transaction time, skipped rows and largest packet.

### Q5 · Board read, search, stars and deep links · F02, F08

`backend/tc/store.mjs:4–31` loads `SELECT revision ...`, `SELECT id,name ... ORDER BY position`, `SELECT id,list_id AS listId,details ... ORDER BY position` and `SELECT task_id ... AND actor_ref=?` using the same owner pair. `routes.mjs:96–114` does the exact-task check and search in memory. `shared/tc/model.mjs:80–110` normalizes text, scans tasks and looks up lists per match term. The 100-result limit is applied **after** filtering. Open and search are full-board reads even for a single hit. Indexes alone cannot fix a request for the entire board.

**Candidate.** First eliminate duplicate snapshots in F02. Then project just the fields needed for search and visibility, carry out multi-term normalization once per task using the existing JS semantics, and omit star reads on a search that does not use stars. Preserve the authorized consistent snapshot. Example read sketch:

```sql
SELECT id, list_id, position,
       JSON_UNQUOTE(JSON_EXTRACT(details, '$.title')) AS title,
       JSON_UNQUOTE(JSON_EXTRACT(details, '$.notes')) AS notes,
       JSON_UNQUOTE(JSON_EXTRACT(details, '$.scope')) AS scope,
       JSON_EXTRACT(details, '$.parentId') AS parent_ref,
       JSON_EXTRACT(details, '$.completedAt') AS completed_at,
       JSON_EXTRACT(details, '$.deletedAt') AS deleted_at
FROM tc_tasks
WHERE workspace = ? AND member_ref = ?
ORDER BY position;
```

Decode JSON null correctly. Enforce parent visibility and list membership before counting results. A safer first experiment can retain the original task projection and optimize filtering alone. JSON extraction can regress CPU if notes dominate. The primary key already supports `WHERE workspace=? AND member_ref=? AND id=?` for a validated target. Do not return a target merely because it exists. Verify current access, parent, list, workspace and relative board revision. If an exact jump must show the entire list, a single authorized board response can be preferable to per-row queries.

Index trials at representative scale only: `tc_lists(workspace,member_ref,position)`, `tc_tasks(workspace,member_ref,position)` for ordered data, and `tc_stars(workspace,member_ref,actor_ref,task_id)` when actor filtering discards most star rows. The existing star key places task before actor for FK support. Retain that constraint. The added ordering indexes make moves more expensive and may be unnecessary given the caps. Compare payload, rows examined, database CPU and handler time using hidden parents, deleted tasks, Unicode, identical titles and many actors.

### Q6 · Shared revision and reorder persistence · F08

`backend/tc/store.mjs:34–75,78–110` uses `INSERT ... ON DUPLICATE KEY UPDATE revision=revision`, then a locking revision read, then `UPDATE tc_revisions SET revision=revision+1 WHERE ... AND revision=?`. Per-list and per-task upserts run in loops. Position changes rewrite JSON even when only order changed. Normal star changes diff arrays with repeated membership checks. No new index is needed for a primary-key point update.

Keep the board transaction and compare-and-swap. Compare by ID with maps, separate changed content from changed positions, reject stale revisions as soon as the locked head is available, and batch only authorized position changes. Example for two assignments with bound values:

```sql
UPDATE tc_tasks
SET position = CASE id WHEN ? THEN ? WHEN ? THEN ? ELSE position END
WHERE workspace = ? AND member_ref = ? AND id IN (?, ?);
```

Use validated chunks within the same transaction. The first-to-last 1,500-row case currently implies 1,509 commands. Chunks of 100 would need 15 position updates if all content is unchanged. This is a command-count illustration, not a measured speedup. A gapped ordering scheme is a later option if large moves dominate. Compare complete order, child positions, stars, repeat successors, affected IDs, lock time and conflict responses. A separate column or index change requires versioned migration planning. The existing shape signature in `backend/tc/migration.mjs:6–15,36–52` can reject out-of-band DDL.

### Other database paths and non-findings

- Ticket POST, PUT, PATCH and DELETE are single data statements in `backend/server.js:187–201,349–364`. Customer edit, disable and delete use unique serial (:233–283). No per-row fetch waterfall was found in those controllers.
- The report GET is a primary-key LEFT JOIN. It distinguishes an absent ticket from an absent report. PUT uses an INSERT ... SELECT with upsert to preserve ticket existence (:203–226). Keep both semantics. The FK cascades in `backend/schema.sql:28–33` are real engine work but not extra HTTP commands.
- The setup scripts and migration inventory use administrative SQL and collision checks outside request handling. Do not run them as benchmarks. The list and task FK indexes serve different access patterns from primary IDs. No redundant index was proved.
- A board revision conflict occurs at the application layer even when MariaDB reports no deadlock. Measure 409s independently from lock counters. A 409 followed by a read is expected, not a reason to replay the mutation.

## 11. API and Network Findings

**Critical paths.** The normal app starts ticket data and team availability independently. A direct directory link adds customer data. The feature module waits on availability and its JS import, then reads state. A deep link adds the target call. Ticket selection and calendar result traces are in §§8 and 13. Keep genuinely dependent sequences, such as access validation before data and a successful save before confirming a download. Independent options include fetching export code on explicit intent while the save runs, and avoiding an extra directory fetch if an authorized snapshot is available.

**Cache and compression.** `backend/server.js:16`, `frontend/worker.js:3` and `frontend/src/tc/adapter.js:4–8` avoid storing dynamic responses. Preserve this for sessions, reports, policy, search and personal data. Use scoped memory-only snapshots rather than shared HTTP caches for those records. The local endpoints were uncompressed. Worker forwarding reconstructs response headers (:78–94), so actual edge compression and cache status must be measured on an authorized hosted trace. Test compression for sufficiently large JSON if wire delay dominates. Measure CPU and bytes together. Never weaken token isolation, cache policy or response security. Use immutable caching only for content-hashed static files, with separately revalidated HTML.

**Connections, retries and timeouts.** Worker health has a 5 s deadline and normal proxy requests 30 s (`frontend/worker.js:43,75`). The local UI fetches at `useRecords.js:5–14` and `tc/adapter.js:3–19` have no fixed deadline. Abort-on-unmount is present on several reads. No bounded acquisition wait, handler deadline or per-query timeout is explicitly configured in the two pool definitions. A client abort does not guarantee a stopped database query or an uncommitted write. Test queue limits and request budgets only with traces. Use a bounded retry with jitter for safe transient reads, report ambiguous write outcomes and reconcile before resubmission. No uncontrolled automatic write retry loop was found.

**F10.** A separate idle trace recorded a single extra `GET /api/tc/availability` over 15.7 seconds. This is policy polling, not task content synchronization. `Feature.jsx:7–40` also checks focus, retries non-404 failures after 15 s and clears the timer on cleanup. `adapter.js:30–37` coalesces concurrent requests within one JS context only. The host validates access on each operation. Keep that guarantee. Avoid polling while hidden only with an approved revocation policy, clear sensitive views on expiry and revalidate before revealing content on resume. Do not replace this with a global cached permission.

## 12. Infrastructure Findings

| Dimension | Observed or configured | Unknown and implication |
|---|---|---|
| Processes | One private Vite launcher, separate loopback API and MariaDB. Snapshot working sets about 66.8, 47.4 and 19.4 MiB respectively. Cumulative CPU seconds 8.95, 1.91 and 4.61, different process lifetimes. | Single snapshot, not utilization, heap or capacity. Record CPU per interval, private bytes, RSS, GC and event-loop delay during a slow operation. |
| Database | 16 MiB InnoDB buffer pool, 151 max connections, 1 MiB max packet. Uptime 6,476 s. Seven connected and one running at sample, maximum used seven. | Includes other connections and the audit. No evidence for pool growth. No precise per-pool occupancy series. |
| Engine counters | 955 physical buffer-pool reads vs 31,424 logical requests, 437 disk temp tables of 1,720 temp tables, zero row-lock waits and deadlocks at snapshot. Slow log and Performance Schema off. Slow threshold 10 s, zero reported slow queries. | Global since-start counts, affected by startup and administrative queries. Cannot assign disk temp tables to iTech or infer healthy subsecond tails. Measure deltas and disk queue depth before tuning. |
| Hosting | `frontend/wrangler.jsonc` binds static assets and VPC service. `worker.js:98–118` directs API calls. `frontend/vite.config.js` and `tc-review/local.mjs` have different proxy paths. | No evidence of active release hash, cache hit rates, tunnel latency, edge region, user geography or production TLS behavior. No public probe. |
| Compute and scale | No project Docker, orchestration, load-balancer, cluster or CPU/memory quota definition found. No persistent background worker queue. | Absence of checked-in configuration does not establish deployment topology. Capture quotas and throttling from the actual runtime before provisioning. |
| Storage and logging | Local raw SQL, browser-generated PDF and parsed Excel, bounded error logs. No file download hop through the API. | No evidence of synchronous per-request disk logging, storage saturation or third-party vendor latency. Need host and database I/O samples to exclude intermittent pressure. |

## 13. Page-by-Page Performance Analysis

Counts below are **logical HTTP API calls / database commands**, excluding static resources, focus/timer checks, OPTIONS, failures and development-only aborts. Each hosted API request traverses the Worker and usually one VPC origin call. Local calls use Vite and Express. Session opening terminates at the Worker. No provider, mail or other external service call was found. Counts refer to steady-state paths unless labeled cold. The actual frequency ranking is unknown. Start instrumentation with the entry path, customer lookup, ticket saves and the shared board because they feed multiple workflows.

### Portal and ticket workflows

| User action and frontend | HTTP and handler | SQL and count | Time or bottleneck → decision |
|---|---|---|---|
| Private link, `main.jsx:11–25` | POST /api/session → Worker openSession, then normal page start | 1 / 0 before boot | Hosted timing absent. Hash validation and cookie precede rendering. Measure separately, retain checks. |
| Dashboard cold, App, TicketPages, Dashboard | GET /api/tickets → formatTicket, parallel GET /api/tc/availability → access | 2 / 1, Q1 | Local overview median 373 ms fresh. F01, F06. |
| Date ranges, group clicks, theme and ordinary hash navigation | ticketGroups, fiscalYears, completionSummary, ThemePicker, openGroup | 0 / 0 with ticket snapshot | Local state and filters. F03. A group changes the component key and can reset view state. |
| Ticket filters, name or number, ServiceTickets | Local filter and sort. First mobile match also triggers CustomerMatches | 0 / 0 for tickets, plus 1 / 1 for matching directory | No remote query per digit while mounted. Normalize once and reuse options. |
| New Ticket form or selected match, NewTicket and CustomerPicker | GET /api/customers → list handler | 1 / 1 on form mount. Match then form is 2 / 2 | F05 reproduced. Direct cold new-ticket route also loads tickets and policy. |
| Show more and View Tickets, HistoryRows, TicketHistory | No API. Filter by customerKey and sort | 0 / 0 | 800 ms median Show more at 1,500 synthetic items. F03. |
| New ticket, edit, status/feedback, delete | POST /api/tickets, PUT, PATCH or DELETE /api/tickets/:id → ticket, validation or direct handler | 1 / 1 per action, insert or keyed update/delete | No write timing. Local array replacement and re-render follow. Keep local reconciliation and duplicate errors. |
| Report open, ServiceReport | GET /api/tickets/:id/report → LEFT JOIN, JSON parse | 1 / 1 | No populated report sample. Avoid stale edits or dropped missing-ticket distinction. |
| Save Report, ReportEditor | PUT /api/tickets/:id/report → validateReport and upsert | 1 / 1 when dirty | No automatic refetch. Keep confirmation tied to commit. |
| Save PDF / print, ReportEditor, reportPdf | Dirty download PUT then dynamic chunk. Clean download or print uses client alone | Dirty 1 / 1, otherwise 0 / 0. One extra JS fetch cold | 342 ms one synthetic dirty export. F09. No server PDF job. |

### Customers

| User action and frontend | HTTP and handler | SQL and count | Time or bottleneck → decision |
|---|---|---|---|
| Cold Add Customer, CustomerDirectory | GET /api/customers + tickets + availability | 3 / 2, Q1 and Q2. Navigation from loaded tickets is 1 / 1 | Measured unnecessary ticket dependency. F06. |
| Search and Show more | findCustomers and slice | 0 / 0 after load | Eight more rows per click. F05–06. Keep disabled rules. |
| View, CustomerHistory.Activity | GET /api/customers/:serial/history → customer/ticket join | 1 / 1, Q3 | SQL median 1.27 ms for one customer. Verify distribution. |
| Add one, CustomerForm | POST /api/customers/import → importCustomers. GET /api/customers on success | 2 / 5 for one inserted row including BEGIN and COMMIT | F05, F07. A skipped duplicate can avoid refresh. |
| Edit, hide, undo or delete | PUT /api/customers/:serial, PATCH /api/customers/:serial/history or DELETE /api/customers/:serial then directory refresh | 2 / 2, keyed DML plus Q2 | Redownload after success. Patch only after server confirmation. |
| Excel selection, mapping and preview | CustomerImport → openWorkbook, sheet, prepareCustomers | 0 / 0 plus one lazy JS request cold | 347–374 ms synthetic preview. No workbook upload to API. F09. |
| Submit Excel rows | POST /api/customers/import JSON then GET directory | 2 / U + 4 including transaction boundaries and refresh | F07 and Q4. U = attempted unique inserts. No real writes timed. |

### Tasks and Calendar

| Action and frontend | HTTP and handler | SQL and count on initialized board | Bottleneck → decision |
|---|---|---|---|
| Cold Tasks / Calendar, Feature.start | GET tickets and availability, then GET /api/tc/state → scoped board | 3 / 8 plus feature JS and CSS cold | Direct Calendar trace included unrelated tickets. F06, F08. |
| Warm sidebar entry or route switch | Feature remount, GET /api/tc/state | 1 / 7 | Local Task and Calendar switch windows 161 and 131 ms once. Reuse a validated snapshot where permissible. |
| Date change, day/three-day, list selection, Completed, S | calendar, weekSegments, tasksView, openStars | 0 / 0 | Local calculation and DOM. F04. |
| Search after pause | GET /api/tc/search?q=… → scoped board, search | 1 / 7 per settled nonempty term, Q5 | 160 ms debounce plus server and transfer. Bound stale work. |
| Exact jump from Tasks | GET /api/tc/tasks/:id → board and visibility check | 1 / 7 after search | Keep current authorization. |
| Jump from Calendar | Exact GET → state → exact GET | 3 / 21 after search | F02, 362 ms mock click. |
| Cold #tasks/:id | Tickets, availability, state and exact task | 4 / 15 | One destination snapshot instead of two. |
| List create, rename, reorder, remove. Task add, edit, delete, move, star, completion, repeat, reschedule | POST /api/tc/state → checkRequest, board, apply, reduce, persist, visible | 1 / 9 + W, Q6. W includes changed descendants, lists, successor and star rows. | No separate event write. Preserve duration, midnight display continuation and one successor. |
| Stale revision | POST 409 then GET state | 2 / 8 + 7 in the initialized conflict path, including rollback | No automatic retry. Improve stale detection before reading details. |
| Policy refresh / health | GET /api/tc/availability or GET /api/health | 1 / 0 or 1 / 1 (SELECT 1) | Health is not a normal page dependency. F10. |

A recurring meeting, stand-alone calendar event, provider sync and general file download path were not found. The shared task schedule is the calendar record. A browser refresh may be necessary for another member's changes. The availability timer is not a board refresh.

## 14. Scalability Analysis

**Theoretical scenarios only.** Let N be simultaneously open, foreground, enabled tabs, each in a distinct live session unless noted. For illustration, each performs one business call per 30 seconds, 10% of business calls are writes to one shared board and availability takes negligible time relative to 15 seconds. Real rates and endpoint mix must replace these assumptions. Polls approximate N/15 per second plus focus events. User calls approximate N/30 per second. A synchronous burst can be much higher. A rough one-pool utilization estimate is arrival rate into that pool × average connection hold seconds / 5. Availability does not acquire a DB connection.

| Tabs | Policy GET/s | Business calls/s | Same-board writes/s | Likely constraint and first measurement |
|---:|---:|---:|---:|---|
| 10 | 0.67 | 0.33 | 0.03 | Large single interactions, dev asset cost, or a shared edit collision. Trace browser and request chain first. |
| 100 | 6.67 | 3.33 | 0.33 | Synchronized focus and first opens, shared revision contention or origin transit. Inspect p95 by route and version conflicts. |
| 500 | 33.33 | 16.67 | 1.67 | Five-connection queues if imports or large moves hold connections. Inspect hold time, rows and bytes. |
| 1,000 | 66.67 | 33.33 | 3.33 | Session and rate-map scans start around this size, with more repeated transfer and contention. Measure event-loop delay and allocation. |
| 10,000 | 666.67 | 333.33 | 33.33 | Offered demand only. One process cannot admit 10,000 simultaneous distinct live team sessions with the current 4,096 limit. Validate capacity and shared session design long before this tier. |

`backend/tc/team.mjs:16–49` grants access from an in-memory map, checks expired entries when the map reaches 1,000 during new session creation, and returns no session at 4,096. The separate rate map in `backend/tc/routes.mjs:18–27` checks expired buckets at more than 1,000 on every request and also caps at 4,096. Distinct actors are not employee counts. One browser can use many tabs. Session lifetime, background timer throttling, restarts and synchronized reconnects change the actual curve.

**Growth by data dimension**

- Ticket and customer reads are O(records) in data moved even when one ticket or eight customers are visible. A fivefold larger response roughly multiplies transfer and parse work at equal record sizes. Sort, grouped history and rendering can grow faster.
- Board actions are bounded by 2,000 retained tasks and 100 lists per board, not by an unlimited database. At that boundary validation rejects further growth. Measure deleted and completed counts before changing caps. Define retention and restoration requirements before considering archival. Stars for expired actors can remain in storage. Do not silently delete historical data.
- A single shared revision provides correctness but serializes writers. For a hypothetical 100 ms lock hold, a board cannot sustainably finish more than about ten such serialized writes/s even with additional API replicas. This is an arithmetic illustration, not a measured hold time. Conflicts can reduce useful throughput earlier.
- Per-replica configured pool budgets add up. At ten connections per replica, fifteen fully occupied replicas would potentially use 150 connections, nearly all 151 currently configured before administration and other applications. Do not deploy that topology based on this calculation.

**Scaling order.** Reduce bytes, request count, DOM work and hot-lock duration. Measure again. Add only evidence-backed indexes and adjust bounded queue budgets. If multiple instances are required, first provide consistent actor sessions, revocation and distributed limits, or explicitly validate sticky routing and failover. Keep a global connection budget and route reads consistently after writes. Only then consider resource changes, additional instances or moving the API closer to its persistent database. No rewrite is indicated.

## 15. Security and Reliability Considerations

1. Scope every read and cache entry to the verified session, board and applicable actor. Recheck access for search and exact opens, even with a fresh-looking client snapshot. Never derive an actor or workspace from caller data. Preserve the host access-link boundary and loopback checks. The private development API should not be exposed as a public speed workaround.
2. Retain CSRF, exact allowed origins, browser fetch metadata checks, binding verification, permission checks before commit, rate and body limits, parameter binding, and no-store on private responses. Policy changes or logout must clear authorized memory and prevent pending callbacks from repopulating it.
3. Preserve optimistic revision conflicts, rollback and deterministic ordering. An apparent timeout is an unknown commit state. Verify before retrying an import, creation or repeat operation. A same-revision retry must not create a second successor, duplicate task or calendar record.
4. Do not change ticket number and report cascades, order of equal dates, dashboard fiscal semantics, disabled-customer visibility, fallback matching, partial mobile search, soft removal, personal stars, recurrence or date-only versus timed scheduling to obtain better timings.
5. Collect random trace IDs, route templates, sizes, status classes and timing buckets. Never log full URLs, private fragments, credentials, cookie values, bindings, queries, customer identifiers, workbook cells, task text or PDF content. Use an approved local sink. Avoid exporting raw HAR or trace files with headers, screenshots or response bodies.
6. `backend/tc/team.mjs` supplies team membership, not individual staff authentication. A process restart changes session actors and star visibility. Any persistence of session identity or retention change needs a separate decision. Optimizing shared lists must not accidentally make stars shared.
7. No production load, external API calls, destructive SQL or synthetic writes to the persistent database belong in validation. Have a separate deployment and recovery review before changing production.

## 16. Recommended Code Optimizations

These are illustrative designs only. Names introduced inside the sketches are proposed helpers, not existing exported methods. No code below was installed. The corresponding query alternatives are in §10.

### F01 · Compare a built shell locally

```js
// Separate isolated comparison harness, never replace the authorized API boundary.
const bundle = await build({
  root: frontendRoot,
  configFile: false,
  envDir: false,
  plugins: [react()],
  build: { write: false, copyPublicDir: false },
  define: { 'import.meta.env.VITE_API_BASE': JSON.stringify('/api') }
})
```

Use the exact same API and data in both arms of a future test. Serve hashed files from the in-memory result with immutable caching and revalidate HTML. Keep the hot-reload server for editing. Do not alias the whole icon library or move PDF and Excel into the entry based on development module sizes.

### F02 · Use one current authorized result for a jump

```js
// Proposed inside mountTasksCalendar, before the first render.
if (initialTaskId) {
  state = await adapter.openTask(initialTaskId)
  const task = state.tasks.find(row => row.id === initialTaskId)
  if (dead) return
  if (!task || !canSee(state, task)) throw new Error('Task unavailable')
  showTask(task)
} else {
  await refresh()
}

// Proposed in the result handler. Navigate first when changing tabs.
if (tab === 'calendar') onTab('tasks/' + result.id)
else await openTask(result.id)
```

Pass the validated hash ID from Feature as the initial task ID and remove the later second open. Preserve abort handling and check the current mount before painting. A denied open must not show a previous board. If the module stays mounted when switching tabs, reconcile Back/Forward and same-hash navigation and recheck permissions. Do not satisfy a deep link from a search projection.

### F03, F05 and F06 · Bound UI and share only the right data

```jsx
// In the owner of the immutable ticket array, outside HistoryRows.
const byDate = useMemo(
  () => [...tickets].sort((a, b) => b.date - a.date),
  [tickets]
)
const options = useMemo(() => collectTicketOptions(tickets), [tickets])
const matches = useMemo(
  () => applyExistingSearchAndGroup(byDate, query, filter),
  [byDate, query, filter]
)
// Preserve the single initial row and the accessible Show more / Show less controls.
const visible = expanded ? matches.slice(windowStart, windowEnd) : matches.slice(0, 1)
```

Determine the overscanned range from measured row heights and viewport. Keep focus and assistive access, or use an explicit next-page control with design approval. Sorting once works for subsequences with stable ties. Expensive options should not be computed by a hidden panel unless needed. Keep saved edits and query state above any route boundary.

```jsx
// Proposed single owner within ServiceTickets. All Hooks remain unconditional.
const needsDirectory = active && (
  (expanded && Boolean(query?.mobile)) || creating || Boolean(selectedCustomer)
)
const directory = useScopedDirectory({ enabled: needsDirectory, sessionEpoch })
return (
  <>
    {showMatches && <CustomerMatches directory={directory} {...matchProps} />}
    {showForm && <NewTicket directory={directory} {...ticketProps} />}
  </>
)
```

NewTicket passes that snapshot to CustomerPicker. Remove the independent hooks from those two consumers. The proposed hook deduplicates pending reads, carries loading, retry and error state, and disposes on identity change. For a direct directory view, either invalidate this snapshot on customer mutations or use a single parent owner above both routes. A successful bulk import still needs reconciliation with canonical server records. For hide/undo, use the confirmed response to update that row and keep an explicit refresh fallback. For server-paged data, never silently apply a global filter to one page.

### F04 · Render by parent and ID

```js
const openIds = new Set(shown.map(task => task.id))
const children = new Map()
const starred = new Set(state.stars)
const roots = []
for (const task of shown) {
  if (!task.parentId || !openIds.has(task.parentId)) {
    roots.push(task)
    continue
  }
  if (!children.has(task.parentId)) children.set(task.parentId, [])
  children.get(task.parentId).push(task)
}
for (const task of roots) {
  renderIntoSection(task, starred.has(task.id))
  for (const child of children.get(task.id) ?? []) {
    renderIntoSection(child, starred.has(child.id))
  }
}
```

Use the existing visibility-filtered list and retain Work/Personal grouping, child order and promotion when a parent is completed. Render only the visible range for large lists. Reconcile existing DOM by task ID rather than rebuilding the search field, status, strip and all rows on every star. A map alone will not solve the DOM count.

### F07 · Limit SQL by encoded bytes

```js
// Proposed lookup batching inside the existing import transaction.
// Choose a conservative configured budget below the measured packet limit.
for (const batch of splitByEscapedSqlBytes(rows, lookupSql, budget)) {
  const args = [batch.map(r => r.customer), batch.map(r => r.name)]
  const bytes = Buffer.byteLength(mysql.format(lookupSql, args), 'utf8')
  if (bytes > budget) throw new Error('Lookup batch exceeds database budget')
  const [existing] = await connection.query(lookupSql, args)
  mergeExistingAndMigratedIds(seen, existing)
}
```

Use an incremental size estimate plus final formatting. Avoid reformatting a growing batch for every row. Include a fallback split for overflow and a controlled error for one oversized row. Only after completing all lookups process writes in workbook order. Maintain existing all-or-nothing semantics. No blind retries.

### F08 · Reduce full-board work

```js
// Request-local derived data after authorization and visibility filtering.
const terms = normal(query).split(/\s+/).filter(Boolean)
if (!terms.length) return []
const listNames = new Map(state.lists.map(l => [l.id, l.name]))
const hits = []
for (const task of visibleTasks) {
  const text = normal([task.title, task.notes,
    listNames.get(task.listId) ?? '', task.scope].join(' '))
  if (!terms.every(term => text.includes(term))) continue
  hits.push(projectCurrentSearchResult(task, listNames))
  if (hits.length === 100) break
}
```

Keep the current NFKC, lowercase and whitespace semantics. Preserve result order. Short-circuit the stale revision inside the transaction before materializing the remaining board, retaining locking and final CAS. For moves, build a previous-position map, compute a change set and use Q6. Once board reads dominate, consider a revision-checked summary or delta contract with a full resync fallback. Do not let a stale cached board bypass access checks.

### F09 · Isolate document work without changing save behavior

```js
// Proposed worker protocol for a selected workbook.
const bytes = await file.arrayBuffer()
worker.postMessage({ requestId, bytes }, [bytes])
// Worker keeps the parsed workbook and returns headers, counts and a bounded preview.
// Ignore previous request IDs. Terminate and discard on close or new file.
```

Keep validation limits on both sides. Preserve formatting, legacy formats and duplicate handling. Use transferables instead of copying a very large workbook back to the main thread. For PDF, measure first-use versus warm cost. Start a guarded module preload on export intent. Keep actual generation after a required successful save. Create a print window on the user gesture. On failure close that window and restore controls.

### F10 · Reduce idle work within the approved revocation window

```js
// Proposed policy scheduler. A paused tab must not redisplay unverified content.
function onVisibilityChange() {
  clearTimeout(timer)
  if (document.hidden) {
    suspendProtectedView()
    return
  }
  void checkCurrentPolicyBeforeResume()
}
```

Keep immediate server-side checks and visible-tab freshness. Coalesce focus and visibility events, guard late responses, remove listeners on teardown and jitter retries within the approved budget. Prefer an expiry queue or periodic incremental session sweep to scanning every active rate bucket on every request if profiling confirms the cost. Never make a denied request succeed for performance.

## 17. Prioritized Action Plan

Implementation and deployment require separate approval. Effort and severity appear in §5. Each row links the change to its source, evidence and implementation examples. Gates are acceptance criteria, not measured future results.

### P0 · Critical incident response

**No immediate code or infrastructure change justified.** If a reported workflow is failing now, collect a sanitized slow trace, host build ID, device class, record-count bucket and response status before attributing it. Escalate if errors, prolonged unresponsiveness or data integrity risk is reproducible. In particular, if a large import failed, determine whether it committed before resubmission. Do not repeatedly retry a timed-out write.

### P1 · High-impact, bounded changes

| Finding and owner | Change and reason | Risk and verification | Reversal and decision metric |
|---|---|---|---|
| F01 · Delivery | Compare built shell with local dev shell on the same authorized path. If users actually receive dev assets, serve optimized hashed assets under the same gateway. | Medium. Guard SPA fallback, current worker allowlist, links, dynamic CSS and cache invalidation. Check new and returning sessions. | Restore previous asset manifest and routing. Compare bytes, count, CPU, LCP and useful-ready p95. |
| F02 · Tasks | Pass one initial exact ID to the module and remove duplicate jump fetches, §16. | Medium. Verify denial after revocation, Completed jump, repeated titles, keyboard focus and browser history. | Revert the jump handler and initial mount together. Require one authorized board read per result click and no extra stale data. |
| F05 · Customers | Share a single directory read through matching and ticket creation. Invalidate after mutations and identity changes. | Medium. Retest add, edit, hide-only, undo, delete, duplicate, selection and permission changes. | Restore per-component hooks. Require one directory response for match → create and equivalent results. |
| F03/F06 · UI | Move stable sort and option generation to the data owner. Avoid the ticket GET on unrelated cold routes. | Medium. Delayed data could lose already-entered drafts or counts. Verify route switching while editing and re-entry. | Restore old mount and selectors. Compare render commits, blocking, unrelated requests and draft retention. |
| F07 · Import safety | Bound lookup SQL by escaped bytes before changing inserts. | Medium. Batch boundaries can break legacy duplicates. Exercise byte limits and duplicates across batches. | Keep the original path for safe small requests, reject unsafe oversize requests explicitly if reverting. Measure largest packet, query count and duplicate parity. |

### P2 · Measured UI and database work

| Finding and owner | Change and reason | Risk and verification | Reversal and decision metric |
|---|---|---|---|
| F03 · Ticket UI | Window expanded rows and bound per-customer activity after preserving keyboard and disclosure behavior. | Medium–high. Variable heights, accessibility, date ordering, Show less and focus. Compare all reachable row IDs. | Retain previous renderer for controlled rollback. Measure 500/1,500-row long tasks, DOM size and return-to-dashboard p95. |
| F04 · Tasks UI | Build parent and star indexes, defer collapsed details and update keyed rows. | High. Reordering, open dialogs, checkbox focus and touch targets. Exercise S and completed children. | Switch back to full renderer. Compare list open, star, move, focus and DOM counts. |
| F06 and S03 · Data access | Add explicit summary, page and detail reads. Trial Q1–Q3 indexes only if examined rows justify them. | High. Search equivalence, UTC boundaries, stable cursor ordering and old client contracts. Compare complete fixture result sets. | Keep current endpoints available during comparison. Revert client first, then remove unused proposed indexes only by reviewed migration. Measure bytes, plans, p95 and write amplification. |
| F07 · Import throughput | After lookup fixes, trial byte-bounded multi-row inserts with duplicate fallback and one transaction. | High. Duplicate races, warning paths, atomicity and generated serial order. Force a failure in the last batch in disposable testing. | Return to single inserts with bounded lookup. Compare commit duration, statements and result counts. |
| F08 · Board service | Build search maps, short-circuit conflicts and write only changed order ranges, Q5–Q6. | High. Cross-board access, lost edits, stale revisions and repeated successors. Test same-board and separate-board edits. | Retain current store path. Compare lock hold, command count, CAS conflicts, response bytes and state equality. |
| F09 · Document UI | Mark parse/convert/render stages. Move the dominant CPU phase to a worker or preload only on export intent. | Medium–high. File compatibility, memory, print gesture and two-page output. Test XLS, XLSX, multiple sheets and PDF/print separately. | Keep synchronous fallback. Compare long tasks, peak heap, preview readiness, PDF readiness and exact exported fields. |
| F10 · Availability | Revalidate on resume, avoid unnecessary hidden-tab requests and replace broad per-request housekeeping if proven costly. | High security sensitivity. Confirm revocation freshness and 401/403/404 behavior. | Restore current interval and original checks. Track requests per session-minute, revocation time and rejected accesses. |

### P3 · Conditional structural work

- **F08/F10, high effort and risk.** If measured contention or capacity requires replicas, design shared session ownership, consistent revocation and admission controls before adding instances. Start with shadow comparisons of policy decisions using synthetic sessions. Validate restart, clock skew, duplicate edits and failure of the session store. Restore single-instance routing and retire the trial store if semantics or latency deteriorate. Track useful writes/s, pool queue, conflicts and authorization error rate.
- **F07/F09, high effort and risk.** Only consider asynchronous server imports if batching cannot fit the measured deadline. Keep workbook validation local and submit authorized JSON jobs with explicit status and deduplication. Verify cancellation, no partial success and replay safety. Roll back by stopping new submissions, draining or reconciling in-flight jobs and restoring synchronous processing. Measure submission-to-durable-result time, not just acknowledgment.
- **S01/S02, conditional.** If traces isolate a slow tunnel, packet loss, disk latency or memory ceiling, trial one routing or resource adjustment at a time in a comparable non-production environment. Preserve gateway policy and connection budgets. Revert the single setting if p95, errors or security degrade. Do not change geography, concurrency limits and schema together.

## 18. Performance Testing Strategy

### Reproducible collection

1. Record working-tree revision, build hash, environment, browser, connection type, viewport, dataset counts and warm/cold condition. Keep the current local launcher separate from the configured hosted service. Use only confirmed non-production origins.
2. For local read sampling repeat the following from a trusted shell against the verified development port. This prints no payload, cookie or URL parameters. It is a suggested repeat procedure, not a load generator. To isolate the direct API, discover the current private port from the launcher process first. Do not assume 9537 remains valid or direct requests to 3001.

```powershell
@'
const pause = ms => new Promise(done => setTimeout(done, ms))
for (const route of ['tickets', 'customers']) {
  const samples = []
  for (let i = 0; i < 25; i++) {
    const start = performance.now()
    const response = await fetch('http://127.0.0.1:5173/api/' + route, {
      redirect: 'error', signal: AbortSignal.timeout(4500)
    })
    const headers = performance.now() - start
    const bytes = (await response.arrayBuffer()).byteLength
    samples.push({ status: response.status, headers, ms: performance.now() - start, bytes })
    await pause(85)
  }
  const sorted = samples.map(x => x.ms).sort((a, b) => a - b)
  const quantile = p => sorted[Math.ceil(p * sorted.length) - 1]
  console.log(route, {
    first: samples[0].ms, mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: quantile(.5), p95: quantile(.95), p99: quantile(.99),
    errors: samples.filter(x => x.status !== 200).length, bytes: samples[0].bytes
  })
}
'@ | node --input-type=module -
```

3. With an approved read-only SQL session, use these statements. Use non-executing EXPLAIN on an unknown workload. Never copy customer identifiers or raw bindings into the report. Run the full Q3 predicate from `backend/server.js:288–296` with a parameterized, locally chosen representative serial. Repeat for several fan-out buckets in synthetic data.

```sql
START TRANSACTION READ ONLY;
SHOW INDEX FROM tickets;
SHOW INDEX FROM customers;
EXPLAIN SELECT * FROM tickets ORDER BY createdAt DESC;
EXPLAIN SELECT * FROM customers ORDER BY serial DESC;
SHOW GLOBAL STATUS WHERE Variable_name IN (
  'Threads_connected','Threads_running','Max_used_connections',
  'Innodb_row_lock_waits','Innodb_row_lock_time','Innodb_deadlocks',
  'Innodb_buffer_pool_reads','Innodb_buffer_pool_read_requests',
  'Created_tmp_tables','Created_tmp_disk_tables','Slow_queries','Uptime'
);
ROLLBACK;
```

4. For browser traces, open a clean synthetic profile, disable extensions, use 1440 × 960 first and a controlled 390 × 844 touch viewport next. Capture at least five empty-cache navigations and paired reloads. Observe navigation, resource, paint, largest-contentful-paint, layout-shift excluding recent input, longtask and event entries. Use event duration threshold 16 ms and group by interactionId. Collect actual field INP with approved lifecycle-aware instrumentation over whole visits, segmented by device and build. Capture screen-ready marks after data and the next paint. Do not use a resource entry count as a count of origin requests.
5. Repeat on a production-mode in-memory build. Recreate §4 with synthetic fixtures generated in memory, active top-level tasks in one list, three ticket statuses in separate correctness tests and script-controlled times. Repeat using the same API in both arms for a valid comparison. Run one zero-delay fixture and one 80 ms per-response delay fixture for the calendar path. Warm dynamic chunks separately. Browser request interception or a temporary loopback-only fake API must block any external destination. No writes to the user's database.
6. For the benchmark in §9, pass a fake pool to the exported `board(pool,identity,mutation,recheck)`. Return one head, a single list, N task JSON rows and no stars. Record every call to query, execute, beginTransaction, commit or rollback. Simulate successful affectedRows. Use one warmup and 20 trials, first-to-last move, star and no-match search. Include JSON serialization and read process CPU, RSS and event-loop utilization across the batch. Keep this separate from tests with a real disposable engine.
7. Existing regression tests to use after a future change, from project root. The second command runs the project's isolated MariaDB and browser harness. It was not used as a write benchmark during this audit.

```powershell
node --test frontend/test/customerMobile.test.js frontend/test/customerWorkbook.test.js frontend/test/reportAmounts.test.js backend/test/serviceReports.test.js
npm.cmd --prefix tc-review test
```

### Missing instrumentation to add only with approval

| Layer | Measurement and collection point | What it would resolve |
|---|---|---|
| Browser | Add marks around frontend navigation, fetch headers, body parse, React commit, task render, workbook read, map and PDF creation. Use React Profiler in an isolated profiling build, inspect allocation and detached-node timelines. | Separates download, script, data wait and layout. Identifies actual hot functions. |
| Worker and network | For a single synthetic trace capture edge receipt, before/after binding fetch, status class, cache status, request count and transfer. Compare with API duration using a random trace ID. | Determines whether latency precedes the origin, resides there, or follows it. Do not subtract unsynchronized machine clocks. |
| Express | Use monotonic `performance.now()` from first middleware through response finish/close. Separate parser, controller, SQL, board load, reducer, persist, stringify, full body and cancellations. Aggregate by route template. | Server p50/p95/p99, error classes, queue delays, timed-out writes and conflict rate. |
| Node and pools | Sample `monitorEventLoopDelay`, `performance.eventLoopUtilization()`, `process.cpuUsage()`, heap, RSS, GC and connection acquisition time. Count pool acquire/release/enqueue per pool. Report useful completions per interval. | Distinguishes CPU from pool starvation. Exclude sensitive payloads, thread IDs and bind values. |
| Database | Read before/after global counters over a known interval. In disposable staging with approved diagnostics, collect normalized statement digest, examined/sent rows, handler reads, lock hold and transaction latency. | Confirms index need, contention or flush cost. Do not enable production logging as a first step. |
| Windows/server | Sample CPU, disk latency, available memory, process private bytes, network and process restarts during the same interval. | Confirms resource exhaustion, storage or external congestion. |

Example read-only Windows sampling commands for an approved interval:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object { $_.LocalPort -in 5173,3306 } |
  Select-Object LocalAddress,LocalPort,OwningProcess
Get-Process -Name node,mysqld |
  Select-Object Id,ProcessName,CPU,WorkingSet64,PrivateMemorySize64
Get-Counter -Counter '\Processor(_Total)\% Processor Time','\Memory\Available MBytes','\PhysicalDisk(_Total)\Avg. Disk sec/Transfer' -SampleInterval 2 -MaxSamples 30
```

Use localized counter names on non-English systems. The database and backend opening ports can change between sessions. Use process ownership to identify each sample.

### Future concurrency tests

Only on disposable synthetic infrastructure with load approval. Start at 1 and 10 virtual users, then 100 and 500 only if previous stages meet safety limits. Evaluate 1,000 and 10,000 only on suitably provisioned isolated infrastructure after addressing the session ceiling. Use realistic think times, independent identities, both hot and disjoint boards, and a mixed route distribution based on actual traffic. Separate read, write, import and conflict bursts. Record client arrivals, completions/s, queue lengths, failures by class, lock waits, event-loop delay and memory. Stop at the first integrity error, authorization failure, unbounded queue or sustained breach of the agreed error budget. No concurrency capacity was certified in this audit.

## 19. Before-and-After Measurement Plan

Run one feature change at a time with identical code outside the tested change, device, network, fixture seed and record counts. Alternate A/B order to limit warm-cache and thermal bias. Report sample sizes, errors, first-hit and steady-state distributions separately. Use at least 30 repeated browser actions for directional p95 and at least 1,000 representative operations for tail decisions in isolated staging. Use sufficient real sessions for field percentiles. The following are **proposed gates**, not delivered improvements.

| Change | Before evidence | Proposed acceptance test | Do not regress |
|---|---|---|---|
| F01 · Shell | Development fresh 9,011,654 bytes, 60 entries, 373 ms overview p50 | In the paired release-like trial eliminate development/HMR payloads and reduce transfer and p95 useful-ready time with unchanged API | Dynamic imports, auth, cache freshness, fallback routes and CLS |
| F02 · Search jump | Three full reads after Calendar result click | Exactly one authorized target read, no extra state request or stale highlight | Revocation, same-title search, Completed, focus, Back/Forward |
| F03 · Ticket list | 45,348 elements, 701 ms median largest main-thread task at 1,500 | Keep mounted rows bounded as N grows. Target no interaction task over 50 ms on reference hardware, then validate real devices | Reachability, dates, status, keyboard, draft and filter state |
| F04 · Task list | 16,523 shadow elements, 321 ms median longest task at 1,500 | Bound active nodes and reduce long-task count on open and star. Compare list and calendar independently | One-level parenting, S, ordering, duration, midnight, keyboard and touch |
| F05 · Directory duplication | Two reads for match → form | One shared fresh read, no subsequent full lookup on selection | Disabled visibility, mobile prefixes, user changes and undo |
| F06 · Unrelated data | Tickets obtained on direct customer and team navigation | Zero unnecessary ticket calls there. Measure payload by total N and visible page size. | Complete totals and matches, missing detail and sorting |
| F07 · Import | Up to 5,003 transaction commands, possible 1,165,161-byte lookup | All formatted statements within negotiated budget. Compare 5,000-row time, lock and count. | Identical serial behavior, skipped counts, warning policy, no partial commits |
| F08 · Shared state | 2,009 mock driver commands on 2,000-row move | Real disposable engine shows bounded batches, lower lock time and fewer position writes. | Stale reject, actor/board isolation, final order and unique successor |
| F09 · Documents | XLSX 101/120 ms and first PDF 209 ms maximum task | Reduce foreground blocking and measure total completion, memory and worker startup separately | Workbook formatting, approval before save, native printing and exact two-page layout |
| F10 · Availability | One request per roughly 15 s per enabled idle tab plus focus | Lower background volume without extending approved foreground revocation delay | Server checks, denial handling and actor separation |

Record before/after mean, p50, p95, p99 when adequately sampled, successes, denials, 409s, 5xx, timeouts, bytes, query count, max long task, CPU and peak memory. Report absolute change and relative change only against a nonzero baseline. Inspect outliers instead of deleting them. Gate releases on matching business results and isolation even when the median improves. Roll back per §17 if correctness diverges or tail latency worsens beyond baseline variation.

## 20. Missing Evidence and Analysis Limitations

### Coverage record

The repository was inventoried from the working directory. The source review followed the executable paths and inspected exact lines for the reported mechanisms. Supporting styles and less central utilities were scanned for relevant operations. This is not a claim that every dependency, test assertion or CSS declaration was manually profiled.

| Scope | Files and review depth |
|---|---|
| Client entry and UI | `frontend/index.html`, `src/main.jsx`, `App.jsx`, `Sidebar.jsx`, `Dashboard.jsx`, `ThemePicker.jsx`, `ChoicePicker.jsx`, `useRecords.js`. Traced mounts, routing, listeners, request ownership and loading states. |
| Tickets | Under `frontend/src/`: `ServiceTickets.jsx`, `NewTicket.jsx`, `tickets.js`, `TicketList.jsx`, `TicketHistory.jsx`, `TicketActions.jsx`, `TicketDateTime.jsx`, `TicketFields.jsx`. Traced filtering, creation, editing, status, deletion, history and presentation. |
| Customer flows | `CustomerDirectory.jsx`, `CustomerPicker.jsx`, `CustomerMatches.jsx`, `customers.js`, `CustomerForm.jsx`, `CustomerRow.jsx`, `CustomerDialog.jsx`, `CustomerHistory.jsx`, `DeleteCustomer.jsx`, `CustomerImport.jsx`, `customerWorkbook.js`. Traced hook use, validation, mutation refreshes and parsing. |
| Reports and presentation | `ServiceReport.jsx`, `reportPdf.js`, `reportAmounts.js`, `serviceTerms.js` usage, local font imports, `public/mark.svg`, logo size, frontend CSS including theme, customer, ticket, report and team styles. Static contents and graphics were not a content audit. |
| Tasks and Calendar | `frontend/src/tc/Feature.jsx`, `adapter.js`, `index.mjs`, `module.css`, `shared/tc/model.mjs`, `backend/tc/team.mjs`, `routes.mjs`, `policy.mjs`, `store.mjs`, `001.sql`, `migration.mjs`, `setup-local.mjs`. Traced state lifetime, requests, access, transactions, rendering, scheduling and search. |
| Host persistence and delivery | `backend/server.js`, `serviceReports.js`, `schema.sql`, `setup.js`, `frontend/worker.js`, `wrangler.jsonc`, `vite.config.js`, package manifests, lockfile versions, frontend and backend READMEs, `tc-review/local.mjs` and `tc-review/REVIEW.md`. Checked configuration paths and boundaries. |
| Test and auxiliary code | Inventoried `frontend/test/`, `backend/test/`, `shared/tc/model.test.mjs`, `tc-review/test/` including browser, team, proxy, zone, stage and run harnesses. Examined fixture and interaction paths. Sample tickets, link rotation and setup utilities are outside the normal request path. No real link or sample records were used. |

### What remains unknown

- No affected-user traces, traffic mix, release metadata, geographical data, field Core Web Vitals, device distribution, percentile SLO, server flame graph, real user concurrency or production database statistics. Production behavior might differ materially from either local scenario.
- The public Worker, tunnel and its backend listener were not queried. No remote logs, customer payloads, private URLs, API secrets, access files, raw database rows or local connection values beyond the approved loopback topology appear here. No source modification or instrumentation was added to a running process.
- No write or load benchmark was run against the persistent database. Isolated import byte tests formatted SQL without sending it. The mock board did not contact a DB. Cold browser caches are not cold disks, cold workers or cold SQL servers. Browser metrics depend on scheduling and the short observation window.
- The app's actual team board was empty of tasks at sampling. Real large-board shapes, outlier text sizes, deep customer histories, lock contention, simultaneous saves, mobile Safari, low-end Android, printing and large production workbooks remain unverified. A few slow synthetic interactions do not establish population-level INP.
- Connection acquisition timing, duty-cycle CPU, sustained throughput, DB server-only execution time, origin serialization, detailed network decomposition, memory retention and true p99 need the instrumentation in §18. No before/after improvement has been asserted.

**First review decision.** Identify the slowest real workflow and its delivery path, then authorize the smallest matching P1 experiment. Preserve the current application and stored records until that change is reviewed.
