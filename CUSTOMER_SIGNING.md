# Customer signatures in iTech

## Ticket creation

In New Ticket → Customer agreement, choose **Sign on Device** for a customer who is present. No email address or public link is needed. The customer reviews the request, enters their name, draws a signature, checks consent and confirms. Supervise the device during the handoff. Closing the dialog or requesting a correction leaves Create ticket disabled. Use **Send email** for remote review.

The customer agrees to save their signature with the ticket for staff to view. The server holds the validated drawing in memory while the technician finishes creating the approved ticket. It writes the drawing and ticket in one transaction. Cancelled, expired and failed requests leave no saved signature. The staff browser submits a single-use approval proof and cannot supply the drawing.

View Tickets loads the drawing with the private ticket detail request only when a history entry opens. The signature acknowledges the request at creation, including after later edits. It is hidden if the original customer no longer matches. Deleting the ticket removes its signature. Previously discarded signatures cannot be restored. Service Report signatures remain temporary.

For a new installation, backend/setup.js creates the table and grants. For an existing database, apply only the CREATE TABLE IF NOT EXISTS ticket_signatures statement from backend/schema.sql and the matching SELECT and INSERT grant from backend/setup.js for the application account. Check the ticket key type and collation first. The table stores strokes, UTC signing time, consent version, and hashes of the original customer reference and reviewed summary. Protect backups as customer data.

All staff installations must use the same database and the updated private API and frontend. Rebuild the customer page with the new consent text before accepting agreements. Pending approvals require one running backend process for the staff connection and customer link. Completed tickets can be viewed across devices after a restart. The email settings for tickets are AGREEMENT_SMTP_HOST, AGREEMENT_SMTP_PORT, AGREEMENT_SMTP_USER and AGREEMENT_SMTP_PASS on the backend only.

## Using a report

1. Open New Ticket → View Tickets → Service Report → Customer E-Signature.
2. For in-person review choose **Sign on Device**. The customer checks the details, charges and terms, enters their name, draws a signature, consents and confirms. Supervise the handoff on a trusted device. A dialog cannot lock the operating system or other tabs.
3. For a link, save the report first. Choose **Generate Signing Link** and leave the report open and connected. In local mode, **Open local signing page** tests the customer side on the same computer. On a configured HTTPS origin, use Copy Signing Link, a locally generated QR, WhatsApp, SMS, Copy Message or optional email. Check the recipient before sharing. Send WhatsApp and SMS manually. Carrier or existing mail charges can apply.
4. The customer opens the private link without an account and selects **Review Service Report**. Only share it with the intended recipient. Anyone holding it can act while it is live. A correction reason replaces signing for that request. Edit and save the corrected report before issuing another link.
5. Wait for **Signed temporarily**. Use Preview Service Report, Save PDF or Print while the same report is open. Save Report and the usual Save PDF save operation write only the ordinary report fields. Signing never changes ticket status.
6. Editing, closing or reloading clears the signature, name entered for signing, remarks and correction notice. Revoke or replace unused links. A disconnect, process restart or expiry can end the handoff. If confirmation is interrupted, check the technician's screen and issue another link if necessary.

The application keeps no Service Report signature history, signed PDF archive or recovery copy. A customer's strokes, name and remarks travel through process memory during remote transfer. The technician's browser retains the result in memory for the current report. Downloaded files, open PDF viewers, print queues, clipboard contents and messages are outside iTech's control. Close viewers and handle copies appropriately. This is an electronic acknowledgement. It does not verify identity.

## Run locally

From the project root with the existing local development database and installed dependencies, use a current Node version supported by the project.

~~~powershell
npm.cmd --prefix frontend run build:signing
npm.cmd --prefix tc-review start
~~~

Use http://127.0.0.1:5173/#tickets for staff. The launcher supplies local defaults for its child process. The customer-only listener binds to 127.0.0.1 on port 3012 and serves the separate build in frontend/tmp/signing. Rebuild it after customer-page changes. Only ticket creation needs the ticket_signatures table. Local Service Report signing needs no signing table. Do not run older signing SQL, setup or PDF archival scripts. They are outside the temporary flow.

## External access requires separate hosting approval

- Use one backend process for the two listeners. Map a dedicated HTTPS customer origin exclusively to the customer listener. Keep the staff API private. Never publish the local portal, local staff bypass or database.
- Configure SIGNING_ENABLED=true, PUBLIC_APP_URL=https://sign.example.com (replace with the real dedicated origin, no trailing slash), SIGNING_PORT=3012 and optionally SIGNING_HOURS (default 48, range 1–720). Omit SIGNING_LOCAL_ONLY for external use. The local launcher uses SIGNING_STAFF_ORIGIN=http://127.0.0.1:5173 for the trusted local staff portal only. For hosted staff, omit that bypass and set the same strong random SIGNING_STAFF_KEY of at least 32 characters in the private Worker secret and backend. Preserve the existing staff session gate.
- The customer URL uses /sign/# followed by a one-use token. The page removes the fragment from the current history entry. Customer POST endpoints are /sign/review, /sign/sign and /sign/correct. Staff POST endpoints under /api/signatures are generate, agreement, agreement-device, agreement-email, ack, revoke and email. Both generate and agreement stream newline-delimited JSON with 15-second keepalives. Allow streaming and disconnect propagation. Disable proxy buffering, disk spooling, caching and sensitive body logging. Keep query strings and tokens out of logs. Check proxy timeouts. A proxy sharing one source IP also shares the customer request limit.
- For Service Reports, only a digest of the random token, report fingerprint and live routing metadata are needed between requests. Each customer action rechecks the saved, allowlisted report. A change invalidates the link. A signature or correction goes directly to the waiting connection. The server waits for a one-time receipt before confirming success. There is no offline queue.
- Optional Nodemailer settings are SMTP_HOST, SMTP_PORT (587 by default or 465 for implicit TLS), SMTP_USER, SMTP_PASS and SMTP_FROM. Keep them on the backend. With no SMTP, use the other sharing methods. No paid API is required.
- To disable remote signing, set SIGNING_ENABLED=false and restart the private backend. Local report drawing remains available. New ticket creation requires remote signing. To roll back all signing UI, restore the prior app build and backend together. No database rollback or deletion is needed.

## Verification

Run npm.cmd --prefix frontend run lint and build:signing as above. From tc-review run node test/signing.mjs in the project's isolated staging environment with Chrome and disposable MariaDB. The test uses synthetic marks, captures test mail locally and checks ordinary saves, one-time handoff, preview, download, print, revocation and cleanup. Run npm.cmd run test:p4 and npm.cmd test in tc-review for the wider regressions. Never send test links to actual customers.
