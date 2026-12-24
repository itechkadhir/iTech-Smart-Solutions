# Customer signatures in iTech

## Ticket creation

Ticket approval is available only for **Service request**. Product sales, Project, AMC and Warranty skip this step. Previously saved signatures remain viewable. Service Report signing is independent of ticket approval and remains available for all request types.

In New Ticket, select **Service request**. Under Customer agreement, choose **Sign on Device** for a customer who is present. No email address or public link is needed. The customer reviews the request, enters their name, draws a signature, checks consent and confirms. Supervise the device during the handoff. Signing is optional. Cancel a pending request to create the ticket without signing. Customer agreement and View Tickets show **Approved** only for a signed ticket belonging to that customer. Otherwise they show **Not approved**, including after cancellation or a correction request. Use **Send email** for remote review.

The customer agrees to save their signature with the ticket for staff to view. For **Sign on Device** in an unsaved New Ticket, keep the form open until the ticket is created. The server holds the validated drawing in memory while the technician finishes creating the approved ticket. It writes the drawing and ticket in one transaction. Cancelled, expired and failed requests leave no saved signature. The staff browser submits a single-use approval proof and cannot supply the drawing.

For remote approval, **Send email** in New Ticket saves the service request as **Not approved** before sending the email. If delivery fails, check ticket history and retry from **View Tickets** to avoid creating another ticket.

View Tickets loads the drawing with the private ticket detail request only when a history entry opens. For an unsigned service request, use **Send email** with the saved address or a one-time alternative, or **Sign on Device** without email. Once the mail server accepts the message, you can close the form or browser. Reopen the ticket to check the approval or a temporary correction notice. The server saves the signature with the reviewed summary and leaves the ticket status and Service Report unchanged.

## After a restart

Emailed links from **New Ticket**, **View Tickets** and **Service Report** survive a backend or laptop restart. The customer can use the original link once the backend and signing site are reachable again with the same database and public signing address. Downtime counts toward the original deadline (48 hours by default). Check the saved ticket or report before issuing a replacement. A replacement invalidates the previous link.

A used, expired, revoked or superseded link stays invalid. A correction request also ends the link. If the saved version, reviewed content or consent has changed, send a new request. Unsaved drafts, live device signing sessions and correction notices do not survive a backend restart. Already saved signatures remain attached to their records.

The signature acknowledges the details reviewed at signing, including after later edits. It is hidden if the original customer no longer matches. Deleting the ticket removes its signature. Previously discarded signatures cannot be restored. Service Report signing is a separate acknowledgement.

For new installations and upgrades follow the [release runbook](backend/ops/README.md). The application setup provisions ticket signatures and the necessary grants. New signed tickets retain the original customer summary alongside the drawing, consent version, signing time and integrity references. Protect backups as customer data.

All staff installations must use the same database and the updated private API and frontend. Rebuild the customer page with the new consent text before accepting agreements. Run one backend process for the staff and signing listeners. Keep the staff view open during device signing. Completed tickets can be viewed across devices after a restart. The email settings for tickets are AGREEMENT_SMTP_HOST, AGREEMENT_SMTP_PORT, AGREEMENT_SMTP_USER and AGREEMENT_SMTP_PASS on the backend only.

## Using a report

1. Open New Ticket → View Tickets → Service Report → Customer E-Signature.
2. For in-person review choose **Sign on Device**. The customer checks the details, charges and terms, enters their name, draws a signature, consents and confirms. Supervise the handoff on a trusted device. A dialog cannot lock the operating system or other tabs.
3. For remote signing, check the customer email address, save the report and choose **Send Email**. After the mail server accepts the email, you can close the report or browser. The customer can sign while the backend is running, up to the deadline in the email (48 hours by default). **Resend Email** sends the same live link again. Use **Revoke Signing Link** to cancel the request.
4. The customer opens the private link without an account and selects **Review Service Report**. Only share it with the intended recipient. Anyone holding it can act while it is live. A correction reason replaces signing for that request. Edit and save the corrected report before issuing another link.
5. Look for **Signed report · Locked** when you reopen the report. The signature and reviewed report save together automatically, including any unsaved details signed on the device. Signing leaves ticket status unchanged. The report is now read-only. Reopen **Customer E-Signature** to view the signature. Preview, Save PDF and Print use the original signed details even after ticket edits.
6. Changing the saved report, replacing the link, revoking it or reaching its deadline invalidates the request. Reopen the report to check whether signing completed before requesting another signature. Correction messages are temporary. A correction request leaves the report editable.

The existing private `service_reports.details` record retains the signature strokes, customer name, optional remarks and rating, consent text, server time and reviewed snapshot, including terms and amounts. The signature needs no separate archive or signing account. Do not run the retired signing installer. Protect these records and backups as customer data. Deleting the parent ticket also deletes its report. Previously discarded signatures cannot be recovered.

The application creates PDF copies on demand. Handle downloads, open PDF viewers and print queues as sensitive information. The signature records an acknowledgement and does not verify identity.

## Run locally

From the project root with the existing local development database and installed dependencies, use a current Node version supported by the project.

~~~powershell
npm.cmd --prefix frontend run build:signing
npm.cmd --prefix tc-review start
~~~

Use http://127.0.0.1:5173/#tickets for staff. The launcher supplies local defaults for its child process. The customer-only listener binds to 127.0.0.1 on port 3012 and serves the separate build in frontend/tmp/signing. Rebuild it after customer-page changes. Ticket approvals use `ticket_signatures`. Report signatures use `service_reports`. The standard setup includes `ticket_email_links` and `report_email_links` for pending email requests. Do not run older signing SQL, setup or PDF archival scripts.

## External access requires separate hosting approval

- Use one backend process for the two listeners. Map a dedicated HTTPS customer origin exclusively to the customer listener. Keep the staff API private. Never publish the local portal, local staff bypass or database.
- Configure SIGNING_ENABLED=true, PUBLIC_APP_URL=https://sign.example.com (replace with the real dedicated origin, no trailing slash), SIGNING_PORT=3012 and optionally SIGNING_HOURS (default 48, range 1–720). Omit SIGNING_LOCAL_ONLY for external use. The local launcher uses SIGNING_STAFF_ORIGIN=http://127.0.0.1:5173 for the trusted local staff portal only. For hosted staff, omit that bypass and set the same strong random SIGNING_STAFF_KEY of at least 32 characters in the private Worker secret and backend. Preserve the existing staff session gate.
- The customer URL uses /sign/# followed by a one-use token. The page removes the fragment from the current history entry. Customer POST endpoints are /sign/review, /sign/sign and /sign/correct. Staff POST endpoints under /api/signatures are generate, agreement, agreement-device, agreement-email, ack, revoke and email. Both generate and agreement stream newline-delimited JSON with 15-second keepalives. Allow streaming and disconnect propagation. Disable proxy buffering, disk spooling, caching and sensitive body logging. Keep query strings and tokens out of logs. Check proxy timeouts. A proxy sharing one source IP also shares the customer request limit.
- The backend stores token hashes, version and review checks, and expiry information for emailed requests. It rechecks the saved record and consumes the link when the customer signs or requests a correction. No open staff browser is required. A report signature and the reviewed report are saved together.
- Optional Nodemailer settings are SMTP_HOST, SMTP_PORT (587 by default or 465 for implicit TLS), SMTP_USER, SMTP_PASS and SMTP_FROM. Keep them on the backend. Without SMTP, use **Sign on Device** for reports. No paid API is required.
- To disable remote signing, set SIGNING_ENABLED=false and restart the private backend. Local report drawing remains available. Unsigned ticket creation remains available. Release the backend, shared code, staff build and signing build together after pending sessions finish. If rolling back, keep report writes blocked on older versions that cannot enforce signed locks. Preserve the saved reports.

## Verification

Run npm.cmd --prefix frontend run lint and build:signing as above. From tc-review run node test/signing.mjs in the project's isolated staging environment with Chrome and disposable MariaDB. The test uses synthetic marks, captures test mail locally and checks ordinary saves, one-time handoff, preview, download, print, revocation and cleanup. Run `node test/approvalRestart.mjs` in the same isolated environment to verify all three email workflows across restarts. Run npm.cmd run test:p4 and npm.cmd test in tc-review for the wider regressions. Never send test links to actual customers.
