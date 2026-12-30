# P5-A business workflow verification

30 December 2026 · Local development · Application revision `5cbdb09`

## Connected customer journey

The test created a fictional customer through Customer Register, edited the contact number, then used the same customer for all five tickets. It checked Pending status and ticket number suffixes, entered a separate quotation from each ticket, saved the applicable documents and checked the saved cards against the actual document numbers.

| Ticket | Customer and request path | Documents checked in the ticket |
|---|---|---|
| On-Call Service | Customer lookup, updated number, brand, product, model, specification, issue and estimated charge | Quotation, receipt, On-Call report and after-service challan |
| Warranty | Customer lookup, updated number, invoice, serial and issue | Quotation, receipt, warranty report and after-service challan |
| AMC | New contract registration, customer lookup, coverage dates, calls, equipment and rate | Contract, quotation, receipt, AMC report and after-service challan |
| Sales | Customer lookup, updated number and typed requirement | Quotation and new-product challan, with no service-only actions or cards |
| Project | Customer lookup, updated number and typed requirement | Quotation and project challan through delivery history, with no service-only actions or cards |

The service report's call type was read-only and matched each service ticket. The after-service challans inherited the recorded work. Sales and project deliveries referenced their own quotations. For the new AMC registration the tester entered the specific unit and issue on the receipt and the unit on the report.

All five tickets were created without a mandatory signature. The test captured approval invitations in memory and opened their links on a separate local signing listener in fresh Chrome sessions. It respected the one-minute resend interval for the shared recipient. Each ticket was completed, reopened to Pending and completed again. After each change the test read back the saved status, signer and signature strokes. It verified the signature control and saved document cards after reload.

The new scenario checks document creation, linkage and retention. Ticket approval is separate from signing a receipt, report or challan. Document signing, locking and PDF actions were exercised by the companion integration suites.

## Companion checks

| Area | What passed |
|---|---|
| Dashboard, Tasks and Calendar | Dashboard counts, shortcut order, midnight refresh, cross-session navigation, scheduling, keyboard moves, edits, recurrence, removal, completion, draft recovery and stale revisions |
| Customers and Master Data | Duplicate protection, Excel preview, validation, rollback, archived records, department-specific duplicates, HSN/SAC lookups, edits and product/service isolation |
| Tickets and AMC | Ticket search, filtering, optional signing, approval invalidation, edits and archive protection, new registrations, existing AMC lookup, coverage, expiry and concurrent renewal protection |
| Quotations | Linking and unlinking, tax-inclusive entry, GST, discounts, historical totals, signatures, simulated email and saved PDF actions |
| Receipts, reports and deliveries | Service call status, signed receipts, report signatures, saved history, export and print actions, partial and full project deliveries, drafts and signed document protection |

## Outcome and limits

- Passed all five linked journeys. The final customer history contained exactly the five ticket numbers with Completed status. The temporary database contained a single customer with five linked tickets.
- Passed 134 unit tests with zero skipped, all 42 integration suites, the two-session task lifecycle, both catalog workbook flows and local safety checks. All 25 frontend and 11 signing assets matched in-memory builds.
- During test development, missing sample fields triggered required-field validation on a challan and the AMC receipt. An initial test counted a linked quotation as a second delivery card. The final test supplies the required values and checks the specific document names. No business code changes were needed.
- Before and after restore-verified backups matched for all 30 local tables by schema, counts and contents. Synthetic records were removed with the disposable databases.
- This verifies local workflows. No email was delivered over the internet. External signing, physical printing, device testing and production readiness remain separate checks. No live hosted application was used for testing.

## Run again

From the project root on Windows with the installed test dependencies and current frontend and signing builds, run `npm.cmd --prefix tools run test:p5a`. The groups were executed separately for this verification.

To repeat only the build comparison and five connected journeys, run `npm.cmd --prefix tools run test:p5a:linked`. Allow several minutes for the shared recipient cooldown. Neither command needs a tunnel or real customer records. If comparing real local backups, use the separate [read-only comparison procedure](P4-F.md#database-comparison).
