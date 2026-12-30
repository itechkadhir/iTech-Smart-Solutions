# P5-F • Optimizing 100 concurrent reads

Compared with [the initial P5-F review](P5-F.md) on 30 December 2026. The timings cover local HTTP, parsing and response checks. The p95 is the time within which 95% of individual requests finished.

## Changes

- The dashboard now uses an index for the latest four active tickets and a covering index for its status and date summary. The time-zone and fiscal-period calculations are unchanged.
- Quotation history uses the saved order to page ten keys before loading documents and ticket links. An indexed count in the same statement keeps the total consistent. Older quotation tables, searches and ticket-scoped pages keep their existing matching rules.
- Each operation groups identical requests by validated options. A request arriving after SQL starts must use a later read. Results are released after completion. There is no persistent cache or fixed delay for isolated requests.
- For concurrent ticket number and customer lookups, up to 64 eligible requests can use one scan to identify possible matches. An overlapping search waits up to a nominal 12 ms to form its group. Only simple ASCII terms containing a letter qualify. Each search applies the original predicates, exact customer matching, sorting, pagination and approval checks in the same repeatable-read transaction. If more than 256 tickets match the combined terms, the normal queries run instead.
- Searches by phone, non-ASCII text, punctuation outside the allowed set and approval filters retain their original SQL. A single lookup can still scan both tables. The database connection limits and all write paths are unchanged.

## Results

The optimized run included 100 independent sessions, 100,000 sample tickets, 50,000 customers and 25,000 quotations. The compared runs used the same machine, request mix and database pool limits at different times. The application also received an independent quotation revision change between runs. The numbers are observed local timings, with no guarantee of the same improvement on different hardware.

| Workload | Original p95 (ms) | Final p95 (ms) | Reduction |
|---|---:|---:|---:|
| 10 simultaneous, mixed | 621.3 | 489.5 | 21.2% |
| 25 simultaneous, mixed | 1,156.3 | 948.5 | 18.0% |
| 50 simultaneous, mixed | 2,403.3 | 1,149.9 | 52.2% |
| 100 simultaneous, mixed | 4,244.1 | 1,243.4 | 70.7% |
| 100 simultaneous, focused | 11,901.0 | 1,051.9 | 91.2% |
| 100 staggered, mixed | 252.1 | 245.0 | 2.8% |
| 100 staggered, focused | 10,235.4 | 627.2 | 93.9% |
| 100 different simultaneous searches | 10,856.0 | 2,370.0 | 78.2% |

The focused test divides requests between the four features below. The mixed test distributes them across 15 scenarios. In the staggered tests each session issues six reads ten seconds apart. The additional different-search comparison used 50 distinct ticket numbers and 50 distinct customer names, verified against expected result IDs.

| Feature | Original mixed burst (ms) | Final mixed burst (ms) | Original staggered mix (ms) | Final staggered mix (ms) |
|---|---:|---:|---:|---:|
| Dashboard | 4,425.6 | 1,203.4 | 320.8 | 341.6 |
| Quotation history | 5,045.5 | 859.2 | 127.1 | 16.2 |
| Ticket number | 3,505.3 | 1,448.4 | 250.2 | 395.8 |
| Customer ticket search | 3,555.5 | 1,468.8 | 247.1 | 415.3 |

The main improvement is under contention. In the 100-session mixed burst, 112 of 160 requests to these four features could share a pending read. Staggered traffic had less work to share. Individual ticket searches and the dashboard had higher staggered p95s than in the first run. The application still checks arbitrary substrings and linked customers. Future work should measure selective search options separately and preserve full results.

All 2,725 measured requests matched expected responses. The API finished 2,895 requests including session setup and browser traffic, with no errors or aborts. The browser completed 13 cycles without duplicate calls. The final focused staggered run finished in 60.2 seconds versus 68.1 seconds before. The peak server memory reading was 214.8 MiB. This run does not measure long-term memory growth.

Original run `p5f-1798624666210` and final run `p5f-1798626027348` used the same 2,725-request schedule. The distinct-search comparison used the original application revision `55ec202` and the optimized working tree on `01c63cf`.

## Reproduction and safety

From `tools`, run `npm run test:concurrent` for the focused checks and `npm run test:p5f` for the full measurement. The fixtures create temporary MariaDB databases with generated records and remove them after testing. Each P5-F run saves its detailed results under `.stage/p5f-<timestamp>`. The profiler counts every HTTP response. Database timing statistics apply only to the callers that actually executed SQL, so shared responses do not duplicate statement or checkout time.

For an existing installation, verify a restore first. Apply only the two final online index statements in [schema.sql](../../backend/schema.sql) after checking the target database. The tickets statement adds `ix_ticket_recent` and `ix_ticket_active_status`. The quotation statement adds `ix_quotation_revision`. All three are secondary indexes. No ticket, customer, quotation, signature or linked document needs to be rewritten. The previous queries can run with the indexes present.

These tests cover simulated concurrent readers on one local machine. Timings vary with machine load and record distribution. They do not establish a maximum number of staff or predict internet latency, simultaneous saves, PDF generation or signing performance.
