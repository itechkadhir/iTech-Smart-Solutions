# P4-A regression coverage

Run `npm.cmd --prefix tools run test:p4a` from the project root on the Windows development machine with the existing test dependencies. A nonzero exit means the run did not pass. Investigate the first failing assertion and rerun the affected workflow before repeating the complete check.

The command first checks simulated listeners, temporary backup restores and disposable database ownership. It then runs `test:p3e`, including unit tests, the two-session task lifecycle and the integration suites in [p86.mjs](p86.mjs). The integration tests use disposable records, loopback services and simulated delivery. They do not require an active Cloudflare tunnel. The chain stops if a prerequisite fails.

## Ticket history and signature expectations

| Item | Regression to prevent | Test |
|---|---|---|
| P4.1 | A missing or misplaced column or menu points to the wrong ticket. Check all eight headings and the corresponding cells and action on every first-page row. | [recordControls](recordControls.mjs), invoked by [p2 --p4](p2.mjs) |
| P4.2 | A filter loses, duplicates or misclassifies a ticket. Compare every approval page with independently seeded IDs. Verify list/grid identity, combined selections, mobile reset and pending invitations. | [regressions](regressions.mjs), [ticketApproval](ticketApproval.mjs) |
| P4.3 | Optional signing prevents creation or grants approval without proof. Create signed and unsigned On-Call tickets, reload the unsigned ticket, check Pending and Not approved, then verify the original signature remains intact. | [ticketRequests](ticketRequests.mjs) |
| P4.4 | A fixed defect returns. Keep the checks below in the automated run and extend this table when fixing a new defect. | [test commands](../package.json) |

## P4.4 defect map

| Audit item | Expected result | Test |
|---|---|---|
| P0.1 | Archiving a parent retains signed documents and signatures byte for byte. | [recordProtection](recordProtection.mjs) |
| P0.2 | Customer removal preserves linked tickets, including historical matches. | [customerDeletion](customerDeletion.mjs) |
| P0.3 | Linked-record impact is checked again on confirmation. Stale confirmations fail. | [recordProtection](recordProtection.mjs), [customerDeletion](customerDeletion.mjs) |
| P0.4 | Simulated five-minute checks repeat, independent databases stay online, and daily backups are verified, reused or replaced when invalid. | [safetyListeners](safetyListeners.ps1), [localSafety](localSafety.mjs), [safetyShutdown](safetyShutdown.mjs) |
| P1.1 | Original acknowledgements survive edits and subsequent approvals. | [approvalProtection](approvalProtection.mjs) |
| P1.2 | Material edits revoke approval. Internal edits do not. Reverting an edit cannot revive an old signing link. | [approvalReview](../../backend/test/approvalReview.test.js), [approvalProtection](approvalProtection.mjs) |
| P1.3 | History, detail and PDF approval states agree, including pending requests and signed revisions. | [ticketApproval](ticketApproval.mjs), [approvalProtection](approvalProtection.mjs) |
| P1.4 | Switching the request type does not submit hidden charges or erase preserved historical amounts. | [ticketCharges](ticketCharges.mjs) |
| P1.5 | View Tickets opens the selected row across pages and sort orders. | [exactTicket](exactTicket.mjs) |
| P1.6 | Renumbering a ticket preserves the correct quotation relationship. | [quotationIdentity](quotationIdentity.mjs) |
| P1.7 | Current AMC dates agree across views without replacing a signed PDF. | [amcSync](amcSync.mjs) |
| P1.8 | Overlapping AMC periods are rejected, including concurrent edits. | [amcRenewalProtection](amcRenewalProtection.mjs) |
| P1.9 | Material renewal edits require fresh confirmation. | [amcRenewalProtection](amcRenewalProtection.mjs) |
| P2.1 | Split tax reconciles to the paisa. | [quotationAccuracy](quotationAccuracy.test.mjs) |
| P2.2 | Line amounts, discount, tax and total agree after saving and exporting. | [quotationAccuracy](quotationAccuracy.mjs) |
| P2.3 | Mixed-rate and reverse-priced lines retain the entered inclusive amount across quantities. | [quotationAccuracy](quotationAccuracy.test.mjs) |
| P2.4 | Excel preview and import preserve the customer type. | [customerWorkbook](customerWorkbook.mjs) |
| P2.5 | Distinct customers stay distinct. Duplicate or conflicting imports cannot create partial batches. | [customerImportAccuracy](customerImportAccuracy.mjs) |
| P2.6 | Reprints keep historical totals. Reimports preserve IDs and ticket links. | [quotationAccuracy](quotationAccuracy.mjs), [customerImportRollback](customerImportRollback.mjs) |
| P2.7 | Increasing a discount cannot raise the total in the mixed-tax regression case. A final-row error rolls back the entire import. | [quotationBoundaries](quotationBoundaries.test.mjs), [customerImportRollback](customerImportRollback.mjs) |
| P3.1 | Rapid task actions persist in order across reloads. | [taskSaves](taskSaves.test.mjs), [taskReliability](taskReliability.mjs) |
| P3.2 | Saved appears only after the last pending write is confirmed. | [taskReliability](taskReliability.mjs) |
| P3.3 | Failed saves keep drafts and retries do not duplicate a task. | [taskReliability](taskReliability.mjs) |
| P3.4 | A temporary reconnect keeps the editor open. Actual access denial closes it. | [taskReliability](taskReliability.mjs) |
| P3.5 | Start times require a date and a valid duration. | [calendarValidation](calendarValidation.mjs) |
| P3.6 | Empty lists can be archived without losing historical tasks or reusing protected IDs. | [taskStorage](taskStorage.mjs) |
| P3.7 | Dashboard dates and schedules refresh on midnight and resume without duplicate reads. | [dashboardMidnight](dashboardMidnight.mjs), [taskLifecycle](taskLifecycle.mjs) |
| P3.8 | Day and three-day navigation, keyboard moves and recurrence respect calendar boundaries. | [calendarValidation](calendarValidation.mjs) |
| P3.9 | Dialog names, keyboard navigation and focus survive saves, cancellation and read-only access. | [taskAccessibility](taskAccessibility.mjs) |
| P3.10 | Deleted history frees capacity. Completed tasks and subtasks still count. Concurrent creates cannot exceed the limit. | [taskStorage](taskStorage.test.mjs), [taskStorage workflow](taskStorage.mjs) |

P0.5 and P0.6 were deferred. This suite does not change network access or certify live email delivery, real customer signing, physical printing or production capacity.
