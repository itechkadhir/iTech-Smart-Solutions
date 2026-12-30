# P5-E data integrity and recovery

30 December 2026 · Development application revision `70ade8a` · Windows, MariaDB and Chrome

## P5-E.1 resolution

The two duplicate-ticket failures below are resolved for new drafts in the updated client. New Ticket and AMC registration generate a submission ID per draft. The database reserves it in the same transaction as the ticket, number, customer, products and any associated signature or registration. A rollback releases the reservation. An identical retry returns HTTP 200 and the saved ticket ID. A changed request with the same ID returns 409. Archived or deleted tickets cannot be recreated by replaying their original request.

The signing stream consumes the approval once. The server accepts a retry after the proof has cleared, but rejects a replacement proof. The submission table stores request and proof digests and a ticket link. It stores no raw signature or proof. Editing, signing and creating a separate identical draft keep their previous behavior.

Verified both original failure cases, signed approval replay, new and existing AMC registration, renewal, eight concurrent submissions, changed content, renames, archive and deletion. All 16 original recovery suites, the added concurrency suite, AMC registration checks and 134 unit tests passed. The isolated outage and restart tests used temporary data. All 30 pre-existing local tables matched across verified backups before and after adding the empty submission table.

The database installer runs after ticket identities are available. Deploy it before enabling the updated API and frontend. Older clients without a submission ID remain compatible but cannot identify a retry. Closing a draft and opening a new form starts a fresh submission.

## Original result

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

Run `npm.cmd --prefix tools run test:p5e` from the project root. This opt-in command uses disposable instances, local Worker simulation and synthetic records. It includes the two original duplicate-ticket cases and a concurrent submission test. Reproduce the cases individually from `tools` with `node test/recovery.mjs` and `node test/ticketRetry.mjs`. The outage test disconnects a private database link. It does not stop XAMPP or simulate physical disk failure.

Keep business data checks separate. For trusted local BackupNow files with adjacent verification manifests, run `node tools/test/restoreIntegrity.mjs "<before.sql>" "<after.sql>"` from the root. Only the local safety folder is accepted. A difference fails the comparison, including legitimate concurrent activity. Investigate changes without restoring over the live database. Never commit snapshots or customer records.