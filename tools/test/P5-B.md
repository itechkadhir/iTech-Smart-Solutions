# P5-B email and customer e-signature verification

30 December 2026 · Development · Application revision `205802b`

## Result

All 12 integration suites passed. The 12 Worker checks also passed and are part of the 134 passing unit tests. No tests were skipped. In-memory builds matched all 25 staff and 11 signing files.

| Area | Verified with disposable records and simulated mail |
|---|---|
| Ticket approval | On-Call Service, Sales, Project, Warranty and AMC invitations, signature return, approval state, history filters and PDF status. Changes to approved details invalidate old requests. |
| Customer links | Expiry, cancellation, replacement, concurrent use, correction, throttling, failed delivery rollback and the local notification fallback. |
| Service reports | A new connected test sends an invitation to an in-memory mailbox, opens the captured link in a separate mobile-sized Chrome session and signs the same report. It repeats this for On-Call, Warranty and AMC. |
| Terms | Only the On-Call invitation includes the minimum service charge. Warranty and AMC attachments match the corresponding bordered terms. Each review points to its own terms. |
| Signed delivery | Staff see the customer signature. The engineer signature stays intact. Reusing the link returns HTTP 410. The captured PDF matches the signed preview byte for byte. Repeating the same send returns HTTP 409 without another email. |
| Other documents | Quotation totals and signed attachments, signed product receipts, missing recipient handling, warranty signing, AMC coverage notes and preservation of previous signatures. |

The new test loads the same mail library entry point as the backend. It checks recipients and PDF bytes in the serialized message. The browser routes customer requests through the development signing Worker code in memory to a temporary local listener. It cannot send the synthetic signing request to the hosted site.

## Read-only development check

The development signing page opened without a token and displayed no signing controls. The Service, Warranty and AMC terms pages returned HTTP 200 with caching disabled. All 12 Service, 22 Warranty and 27 AMC clauses expanded and matched the bundled text at a 390 × 844 viewport. The warranty PDF responded with a PDF header. The browser check used only GET requests.

No real email was sent and no signature was submitted to the development or production site. SMTP authentication, inbox delivery, external submission with a real customer link and physical phones remain unverified. No production site or tunnel was used for these tests.

## Data and repeatability

The runner uses temporary MariaDB instances and strips inherited mail credentials. Before and after restore-verified backups matched across all 30 local tables by schema, row count and contents. Application code, UI, colors and configuration stayed unchanged.

From the project root on Windows with the test dependencies installed, run `npm.cmd --prefix tools run test:p5b`. This runs the Worker checks and the 12 isolated integration suites. The full unit suite, build comparison, live read-only check and [backup comparison](P4-F.md#database-comparison) were run separately.
