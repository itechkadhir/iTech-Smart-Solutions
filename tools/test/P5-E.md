# P5-E data integrity and recovery

30 December 2026 · Development application revision `70ade8a` · Windows, MariaDB and Chrome

## Result

**One open defect.** Fourteen integration suites passed. Two tests reproduced the same duplicate-ticket defect at the API and browser levels. The initial group covered 15 suites. The browser confirmation was run separately and added to the P5-E command. The five local safety checks and all 134 unit tests passed. Both development builds matched the source (25 application files and 11 signing files).

## High priority finding

An automatically numbered ticket can be saved twice if its confirmation is lost and the same draft is submitted again.

- In a disposable API process, the test stopped the process immediately after MariaDB committed the sale. The ticket, customer and ticket identity survived restart. Replaying the original blank-number request returned HTTP 201 again and created an additional ticket with the next number.
- In Chrome, two immediate Create ticket clicks sent a single request. The simulated connection reset discarded the successful response. The form showed a save error and retained the Project draft. Clicking Create ticket again increased the count from one to two.
- An explicit ticket ID was protected. Concurrent submissions produced one 201 and one 409. A repeated quotation ID and revision were also protected. Tasks recovered from a lost response with a single addition.
- Until fixed, check Ticket History for the customer and request before retrying an uncertain save. Do not renumber existing tickets.
- Recommended fix for separate approval: give each new draft a unique submission ID, persist it with the resulting ticket in the same transaction, and return that result on an identical retry. Detect changed content for a reused ID. Give intentional new drafts fresh IDs even when the customer and request are identical. Apply the same checks to AMC registration and signed ticket creation before rollout.

## Recovery checks

| Scenario | Observation |
|---|---|
| Stop API before commit | The temporary process stopped with a ticket visible inside the transaction. Customer, ticket, identity, numbering and line tables matched the original snapshot after disconnect. |
| Database connection interrupted | The private relay dropped existing connections and rejected new ones. The API returned 503. No partial save remained. Restoring the relay allowed a write without restarting the API. |
| Restart after a successful save | The customer and ticket rows matched the original snapshot. The restarted API returned the same signed quotation. |
| Failed and concurrent operations | Customer import rollback after 5,000 attempts, customer removal, product edits, renewals, task conflicts, quotation revisions and delivery quantities passed the relevant regression tests. |
| Documents and approvals | Existing regression checks covered approval persistence across all five ticket types, archived links, preserved historical documents, signatures, signed handovers and service reports. Mail was simulated. |
| Local safety | Listener and ownership guards, active sessions, shutdown, daily backup reuse, extra backups, manifest recovery, detection of missing records and rejection of a write during restore inspection passed. |

## Backup verification

Each local BackupNow file was verified against its manifest and restored into temporary MariaDB storage without a TCP listener. The optional inspection transaction was read-only. It compared hashes of all restored field bytes including nulls, dates and binary documents, validated saved ink using the existing application rules and parsed stored signed PDFs to confirm they had pages. These checks establish storage integrity, not signer identity or legal validity.

- The first snapshot held 414 rows across 30 tables. The next had one extra Project ticket, its matching identity and one sequence increment. All five original tickets were intact. The additional ticket appeared before the browser retry test and contained none of its synthetic markers. The snapshots cannot identify the author.
- The third snapshot no longer contained the additional ticket or its identity. The sequence remained one higher. No repair, deletion or sequence reset was performed by the verification tools.
- The last two snapshots bracketed repeat runs of both failure scenarios. Both had 414 rows. Schema, table counts, dump contents and restored row fingerprints matched. From first to last the only changed table was the ticket sequence.
- All four restores contained the same 13 historical document records, 14 saved signatures and five stored signed PDFs. The originals stayed in private local storage.

## Reproduce

Run `npm.cmd --prefix tools run test:p5e` from the project root. This opt-in command uses disposable instances, local Worker simulation and synthetic records. It exits unsuccessfully while the two duplicate-ticket tests fail. Reproduce the cases individually from `tools` with `node test/recovery.mjs` and `node test/ticketRetry.mjs`. The outage test disconnects a private database link. It does not stop XAMPP or simulate physical disk failure.

Keep business data checks separate. For trusted local BackupNow files with adjacent verification manifests, run `node tools/test/restoreIntegrity.mjs "<before.sql>" "<after.sql>"` from the root. Only the local safety folder is accepted. A difference fails the comparison, including legitimate concurrent activity. Investigate changes without restoring over the live database. Never commit snapshots or customer records.