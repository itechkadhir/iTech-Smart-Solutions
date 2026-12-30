# P4-E memory and API performance

## 30 December 2026 · Local development baseline

The two-hour test passed the response, concurrency and cleanup checks. The main concern is latency during bursts. At 100 simultaneous requests, 95% completed within 4.24 seconds, with a worst case of 5.17 seconds. Under staggered use the corresponding figures were 236 ms and 559 ms. No latency target was assumed.

## Test conditions

- Tested application revision `a5a9925` using the isolated Windows staging harness, Node 26.15.0, a disposable MariaDB instance and one persistent headless Chrome tab.
- Verified synthetic counts before testing. The database contained 50,000 customers, 100,000 sales tickets, 1,000 matching approval records, 25,000 products, 25,000 services, 25,000 quotations and 2,000 open tasks. The fixture uses small repeatable records and simulated approvals.
- Used 100 independent API sessions and 15 read scenarios. Each request includes local HTTP, response parsing and result validation. Durations use the nearest-rank percentile of individual timings. A p95 of 235.5 ms means 95% of measured requests finished within that time.
- Issued 15 warmup requests, 1,110 burst requests and 7,200 sustained requests. All 8,325 passed. The server counted 9,163 completed requests including session setup and browser traffic, with zero HTTP errors or aborts.
- No external tunnel or hosted load generator was used. These measurements exclude internet latency, concurrent writes, large document generation, real email delivery and many simultaneous browser tabs.

## Synchronized bursts

Six waves per level. Each session issued one request per wave. The next wave waited for all responses. The server saw 100 requests in flight at peak.

| Sessions | Requests | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) | Failures |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 60 | 138.1 | 492.7 | 627.3 | 627.3 | 0 |
| 25 | 150 | 334.5 | 1017 | 1115.5 | 1158.1 | 0 |
| 50 | 300 | 868.9 | 2245.5 | 2681.3 | 2785.6 | 0 |
| 100 | 600 | 1801.9 | 4236.8 | 4970.2 | 5166.9 | 0 |

## Sustained reads

Ten sessions each issued one request every ten seconds, staggered to start one request per second for 24 five-minute windows. Browser checks between windows brought total elapsed time for this portion to 2 hours 1 minute 6 seconds.

| Period | Requests | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|
| First 30 minutes | 1,800 | 38.8 | 234.4 | 250.2 | 335.6 |
| Last 30 minutes | 1,800 | 36.3 | 237.8 | 280.5 | 558.8 |
| All windows | 7,200 | 36.1 | 235.5 | 262.2 | 558.8 |

The last half hour's p95 rose by 3.4 ms (1.5%) and p99 rose by 30.3 ms (12.1%). The median fell by 2.5 ms. Occasional slower requests warrant another comparison, but the five-minute p95 samples fluctuated throughout the run.

Each scenario below had 480 sustained requests.

| Scenario | Median (ms) | p95 (ms) | Max (ms) |
|---|---:|---:|---:|
| Dashboard | 236.7 | 280.5 | 558.8 |
| Ticket search by customer | 221.9 | 259.2 | 442.7 |
| Ticket search by number | 191.4 | 224.8 | 292.5 |
| Quotation history | 136 | 155.9 | 214.7 |
| Not approved filter | 108.3 | 133.4 | 168.9 |
| Approved filter | 96.6 | 121.3 | 195.8 |
| Ticket list | 66.4 | 79 | 100.3 |
| Ticket details | 49 | 63.9 | 164.7 |
| Service search | 30.8 | 37.9 | 122.5 |
| Customer register | 27.1 | 34.2 | 88.8 |
| Task board | 15.8 | 29.4 | 51.3 |
| Product register | 19.3 | 24.7 | 73.4 |
| Task search | 14 | 24.6 | 78.4 |
| Calendar today | 13.2 | 21.5 | 122.1 |
| Customer ticket history | 2.5 | 3.6 | 5.2 |

## Memory, connections and repeated calls

- Sampled the API process independently of the load driver. Recorded 1,491 samples with a five-second timer and extra checks after forced garbage collection. Sampled peak resident memory every 250 ms. Peak resident memory was 212.7 MiB.
- From the first to the final sustained checkpoint the server's retained heap went from 32.3 to 32.7 MiB. Resident memory at those checkpoints fell from 117.3 to 110.4 MiB.
- The Chrome tab opened and closed View Tickets 123 times including warmup. After garbage collection its JavaScript heap rose from 4.1 to 4.8 MiB. Each checkpoint showed 746 DOM nodes, 583 page elements and 319 event listeners. No browser errors or duplicate calls were observed within the measured actions. Small retained heap increases merit monitoring over longer periods. This run alone cannot rule out a slow leak.
- The fixture peaked at 11 database connections across two pools of five and the monitoring connection. At most six threads were observed running in a sample. MariaDB reported zero aborted clients and zero aborted connection attempts.

### Follow-up checks

The initial per-action browser counter could finish before the last delayed ticket-list refresh in a batch. Server totals include those calls. The updated counter waits through the refresh delay and records cumulative counts by path. A separate full-data smoke run reconciled all 493 server requests with 350 measured reads, 100 sessions and 43 browser requests. Each of eight dialog cycles produced one history, detail, challan, quotation and list refresh call. The other three browser requests were two initial searches and one availability check. The revised per-path accounting was verified in this short run only. The sustained percentile comparison was recomputed from the original raw timings.

All 134 unit tests passed. Verified local backups before and after the tests matched across 30 tables by schema, row counts and row contents.

## Recommended next check

Profile quotation history, the dashboard and both ticket search paths under the same bursts. At 100 sessions quotation history had the highest p95 at 5.05 seconds, followed by the dashboard at 4.59 seconds. Measure database wait time and query execution separately before changing pool sizes, queries or caching. Repeat the same workload for comparison. These results describe one local setup and do not establish hosted capacity.

## Repeat the test

From the project root on the Windows development machine, use the installed project dependencies, local Chrome and existing XAMPP MariaDB binaries. The fixture creates a temporary database and server on separate loopback ports. It does not require a running app, database service or tunnel. Leave the PC awake until the process exits.

| Command | Workload |
|---|---|
| `npm.cmd --prefix tools run test:p4e -- --smoke` | Full dataset, one wave per level, 15 seconds of accelerated reads |
| `npm.cmd --prefix tools run test:p4e` | Six waves per level and two hours of sustained reads |
| `npm.cmd --prefix tools run test:p4e -- --four-hours` | Six waves per level and four hours of sustained reads |

Evidence stays in the ignored `tools/.stage/p4e-<timestamp>/` folder. Read `summary.json` for results, `requests.jsonl` for timings and `memory.jsonl` for server and database samples. Check the process exit code, `passed` and `fixtureExit` before treating a result as complete. A nonzero exit indicates a failed test or cleanup. Review latency and memory trends against this baseline separately.
