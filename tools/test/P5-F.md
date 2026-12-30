# P5-F • Performance review for 100 staff

30 December 2026 • Local application revision `0bcaeed`

**Mixed, staggered reads performed well. Heavy use of the four busiest features built a queue.** With 100 independent sessions each attempting one read every ten seconds, 95% of mixed requests completed within 252 ms. At the same planned rate concentrated on the four slower reads, that rose to 10.24 seconds. Improve those paths and repeat the test before relying on fast response times for 100 busy staff.

## Measured results

All 2,725 measured requests passed their response checks. The server finished all 2,897 calls, including 100 session setups and 72 browser calls, with zero HTTP errors or aborts. Passing the correctness checks does not guarantee a particular response time.

The p95 is the time within which 95% of individual requests finished. Times here include local HTTP, parsing and validation. Each burst level used six synchronized waves across 15 read scenarios, waiting for each wave to finish. The focused burst used four waves, with 25 of the 100 sessions on each of the four routes per wave.

| Workload | Requests | Median (ms) | p95 (ms) | Max (ms) | P4-E p95 (ms) |
|---|---:|---:|---:|---:|---:|
| 10 simultaneous, mixed | 60 | 93 | 621.3 | 778.2 | 492.7 |
| 25 simultaneous, mixed | 150 | 372.6 | 1,156.3 | 1,274.4 | 1,017 |
| 50 simultaneous, mixed | 300 | 967.3 | 2,403.3 | 2,773.1 | 2,245.5 |
| 100 simultaneous, mixed | 600 | 1,862.2 | 4,244.1 | 5,049.7 | 4,236.8 |
| 100 simultaneous, focused | 400 | 7,730.2 | 11,901 | 13,571.3 | — |
| 100 staggered, mixed | 600 | 38 | 252.1 | 365.8 | — |
| 100 staggered, focused | 600 | 4,019 | 10,235.4 | 11,614.6 | — |

The remaining 15 calls warmed up each scenario once. The 100-session mixed p95 was within 0.2% of [P4-E](P4-E.md). Smaller bursts were slower this run. A single comparison with instrumentation enabled cannot establish a regression. P4-E's two-hour run used a different staggered rate.

In each staggered test, six requests per session were planned over one minute, one start every 100 ms across all sessions. Mixed use finished in 60.1 seconds with at most two requests in flight at sample times. Focused use finished in 68.1 seconds and reached 73 in flight at sample times. The maximum start delays were 21 ms and 361 ms respectively. Including scheduling delays, p95 was 261.6 ms and 10,246.4 ms. The backlog was primarily inside the application.

## Where the time went

The following breakdown covers the **100-session mixed burst** with 40 samples per route. The two averages measure separate parts of a request. Connection wait includes acquiring a database connection. Statement time includes driver work, local database communication, execution, result decoding and any transaction commands. It excludes acquisition. Wait share divides total acquisition time by total elapsed request time for the route.

| Feature | Response p95 (ms) | Mean wait (ms) | Mean statement time (ms) | Wait share |
|---|---:|---:|---:|---:|
| Quotation history | 5,045.5 | 3,743.6 | 560.7 | 86.3% |
| Dashboard | 4,425.6 | 2,947.3 | 831.0 | 77.5% |
| Ticket search by customer | 3,555.5 | 1,668.9 | 656.2 | 70.7% |
| Ticket search by number | 3,505.3 | 1,551.6 | 566.7 | 72.1% |

| Feature | Mixed staggered p95 (ms) | Focused staggered p95 (ms) | Focused staggered wait share | Focused burst p95 (ms) |
|---|---:|---:|---:|---:|
| Quotation history | 127.1 | 10,626.3 | 94.2% | 13,087.2 |
| Dashboard | 320.8 | 10,956.5 | 86.2% | 11,950.3 |
| Ticket search by customer | 247.1 | 5,878.8 | 79.4% | 8,528.2 |
| Ticket search by number | 250.2 | 5,772.9 | 81.7% | 7,906.3 |

The dashboard and quotation history each acquired a connection twice. Each ticket search used one connection. The test kept the P4-E limit of five connections per pool. Across both pools and the administrative connection, MariaDB used at most 11 connections. Waiting dominated during bursts. Increasing that limit alone could move contention into the database.

## Recommended work in order

1. **Dashboard.** It held connections longest on average. The summary groups active tickets by local date and status. Its plan scans tickets. The latest-four query also sorts a large range. Test an index matching archive state and descending creation time and ID. Check whether identical simultaneous summary requests can share work without changing time zones, date boundaries or freshness after saves.
2. **Quotation history.** The slowest burst response came from a page of ten quotations. The plan scans quotation records and uses a temporary table and sort. Test counting and paging by key before retrieving full details and links for a blank search. Verify older quotations, ticket renumbering, customer associations, totals and stable ordering.
3. **Ticket searches.** Both plans scan tickets and customers, even for a full ticket number. Test indexed candidate selection while keeping substring, customer, GST, approval and filter matches, counts and ordering identical. An exact-number shortcut alone could lose legitimate matches.
4. Repeat the same scenarios after each change and compare latency, checkout wait and results. Only then test pool adjustments on an isolated replica. Agree on a response-time goal with staff before a capacity decision.

These are candidates for a later change. The review made no application, schema, pool or UI changes. Query plans describe the optimizer's choices for the synthetic records. Row estimates are not actual row counts.

## Verification and limits

- Ran locally with Node 26.15.0, disposable MariaDB 10.11.19 and one headless Chrome tab. Seeded 100,000 sales tickets, 50,000 customers, 25,000 quotations, 25,000 products, 25,000 services, 2,000 open tasks and 1,000 approval records. The fixture uses small records and recurring search terms.
- Mixed traffic exercised customers, ticket history, list, details, searches, approval filters, dashboard, quotation history, product and service lookup, calendar and tasks. The test checks selected response fields and counts. The focused workload split traffic equally among the four profiled routes.
- Replayed all eight phases from raw measurements and verified 1,460 profiled requests and all response p95s. Thirteen browser cycles showed no duplicate calls or browser errors. The API peaked at 101 in-flight calls including browser traffic. Peak server memory was 217.8 MiB, with 32.8 and 32.7 MiB retained after the two staggered runs. This short test cannot establish long-term memory stability.
- All 137 automated checks passed. All 25 application and 11 signing build files matched the source in memory. The earlier P4-E smoke command also passed all 350 measured requests. Both temporary databases shut down and cleaned up.
- Load stayed on loopback. No hosted traffic or business records were required. This measures reads in 100 simulated API sessions. It excludes 100 full browsers, simultaneous saves, document generation, email, external network latency and production capacity.

## Repeat

From `tools` on the configured development test machine, run `npm run test:p5f`. Profiling runs only on the temporary test server. Check `passed`, `fixtureExit`, phase totals and the per-route breakdowns in `.stage/p5f-<timestamp>/summary.json`. Individual timings and sample history remain local in `requests.jsonl` and `memory.jsonl`. This run used `p5f-1798624666210`.
