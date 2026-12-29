# Customer signatures in iTech

## Ticket creation

In New Ticket → Customer acknowledgement, a signature is optional for On-Call Service. Choose **Create ticket** to proceed unsigned, **Sign on Device** for a customer who is present, or **Send email** for remote review. Finish or cancel an active signature request before creating the ticket.

On-device signing needs no email address or public link. The customer reviews the request, enters their name, draws a signature, checks consent and confirms. Supervise the device during the handoff. If the customer requests a correction, review and update the details before proceeding.

The customer agrees to save their signature with the ticket for staff to view. The server holds the validated drawing in memory while the technician finishes creating the approved ticket. It writes the drawing and ticket in one transaction. Cancelled, expired and failed requests leave no saved signature. The staff browser submits a single-use approval proof and cannot supply the drawing.

View Tickets loads the drawing with the private ticket detail request only when a history entry opens. The signature acknowledges the request at creation, including after later edits. It is hidden if the original customer no longer matches. Deleting the ticket removes its signature. Previously discarded signatures cannot be restored.

For a new installation, backend/setup.js creates the table and grants. For an existing database, apply only the CREATE TABLE IF NOT EXISTS ticket_signatures statement from backend/schema.sql and the matching SELECT and INSERT grant from backend/setup.js for the application account. Check the ticket key type and collation first. The table stores strokes, UTC signing time, consent version, and hashes of the original customer reference and reviewed summary. Protect backups as customer data.

All staff installations must use the same database and the updated private API and frontend. Rebuild the customer page with the new consent text before accepting agreements. Pending approvals require one running backend process for the staff connection and customer link. Completed tickets can be viewed across devices after a restart. The email settings for tickets are AGREEMENT_SMTP_HOST, AGREEMENT_SMTP_PORT, AGREEMENT_SMTP_USER and AGREEMENT_SMTP_PASS on the backend only.

## Approval after ticket creation

In Ticket History → View Tickets → Customer acknowledgement, choose **Send approval email** and confirm the saved address. This works for On-Call Service, Sales, Project, Warranty and AMC. Sending is manual. A ticket already signed at creation shows **Approved** without another request.

An unsigned ticket shows **Not approved** until the customer reviews and signs it. The email link lasts 48 hours by default and works after the staff tab closes. Resending replaces the previous link. A correction request closes the link and shows the reason to staff. Changes to the reviewed details or customer invalidate the email approval for the changed version. Completing or reopening the job leaves approval unchanged.

View Tickets refreshes an outstanding request while open. PDF preview, export and print check the saved approval before rendering. The approval applies only to the ticket. It leaves separate contract and service report signatures unchanged.

Existing installations need the `ticket_approvals` table from `backend/schema.sql` and its matching grant from `backend/setup.js` before updating the API. Rebuild both the staff app and signing page. The table holds hashed link tokens, expiry, review hashes, corrections and signatures. Protect it and its backups as customer data.

## Using a report

1. Open New Ticket → View Tickets → Service Report → Customer E-Signature.
2. For in-person review choose **Sign on Device**. The customer checks the details, charges and terms, enters their name, draws a signature, consents and confirms. Supervise the handoff on a trusted device. A dialog cannot lock the operating system or other tabs.
3. For remote signing, check the customer email address, save the report and choose **Send Email**. Keep the report open and connected. **Resend Email** sends the same live link again. Use **Revoke Signing Link** to cancel the request.
4. The customer opens the private link without an account and selects **Review Service Report**. Only share it with the intended recipient. Anyone holding it can act while it is live. A correction reason replaces signing for that request. Edit and save the corrected report before issuing another link.
5. For the engineer, choose **Service Engineer E-Signature → Sign on Device**. Either person can sign first. Confirming saves the current report and the signature together. Wait for **Signed** before closing. Reopening, PDF preview, download and print use the saved signatures. Signing leaves ticket status unchanged.
6. Editing hides both signatures. Closing without saving leaves the previous version intact. Saving or signing changed details replaces the previous version and requires fresh signatures. **Clear signature** removes the selected signer’s drawing, name, signing time and associated remarks immediately. It preserves the other signature and the customer rating. Revoke unused links. A disconnect, process restart or expiry can interrupt the handoff. Reopen the report to check before requesting a new signature.

The current report stores both drawings, names, UTC signing times and customer remarks in the existing service_reports details JSON. Protect database backups accordingly. Staff can view signatures in the report editor. The public review excludes drawings. There is no separate signature history or PDF archive. This electronic acknowledgement does not verify identity.

## Reviewing terms

Choose **Click Here to Read Terms and Conditions** in a ticket acknowledgement or service report. The separate tab contains the applicable clauses only. Expand each heading to read the full text. **Back to signing** closes that tab. Leave the original signing page open to preserve the drawing, feedback and consent.

On-call acknowledgement and report review emails highlight the minimum service charge. Its amount varies by product. The notice does not set a price or change saved charges. A notification-only email still requires signing on the technician's device.

## Product receipt terms

On-call tickets and service reports retain their 12 service clauses. For product handover use the 23 clauses in the original five-page `PRODUCT RECEIPT SERVICE TERMS.pdf` (stored as `backend/productReceiptTerms.pdf`). The four-page `Service RECEIPT SERVICE TERMS.pdf` is a reference only. Do not attach both versions.

AMC tickets and reports use the 27 AMC clauses. AMC product receipts retain the 23 handover clauses with an explicit exception before the signatures. Check the signed contract, dates, product, site and scope. Clause 11's minimum charge does not apply to covered work. Obtain prior customer approval for charges outside coverage. Keep recording serial numbers, accessories and physical condition and follow the original collection and identity checks. Signing a receipt does not establish coverage, renew a contract or change a price.

Both signers review the same exception. Once either signs, the receipt keeps those terms even if the AMC changes. Older signed receipts retain their original terms. Clearing the only signature returns a receipt to draft review. After both signatures, the automatic email includes the signed PDF and the same exception.

## Warranty receipts

In a Warranty ticket, open **Product Receipt**, save the handover details, then choose **Warranty Terms & Conditions**. The customer can check the products and all 22 clauses, enter their name, acknowledge the terms, and choose **Sign on Device**. This works without an email address or public connection.

**Send Email** uses the saved receipt address and the acknowledgement sender. It attaches the original warranty PDF and includes a private, single-use review link valid for 24 hours. Anyone with that link can sign. Check the recipient before sending and cancel a misdirected request immediately. The customer signs in the browser. The signature returns to the receipt even if the staff dialog is closed. The local API and signing listener must be running. After both signatures are saved, the app attempts to email the final signed receipt with the three warranty pages attached.

For remote signing, route a dedicated HTTPS origin to the customer listener on loopback port 3113, set `AGREEMENT_PUBLIC_URL` in `backend/.env.signing.local` to that origin without a path, and restart the local app. This setting is also used for ticket acknowledgements and service reports. Keep it blank for device-only receipt signing. Never publish the staff portal or API. The customer site serves `/sign`, `/assets/`, `/sign/warranty-terms.pdf` and the two POST routes `/sign/warranty/review` and `/sign/warranty/sign`. Keep request bodies out of logs.

## Run locally

From the project root with the existing local development database and installed dependencies, use a current Node version supported by the project.

~~~powershell
npm.cmd --prefix frontend run build:signing
npm.cmd --prefix tools start
~~~

Use http://127.0.0.1:5173/#tickets for staff. The launcher supplies local defaults for its child process. The customer-only listener binds to 127.0.0.1 on port 3112 and serves the separate build in frontend/tmp/signing. Rebuild it after customer-page changes. Only ticket creation needs the ticket_signatures table. Local Service Report signing needs no signing table. Do not run older signing SQL, setup or PDF archival scripts. They are outside the temporary flow.

## External access requires separate hosting approval

- Use one backend process for the two listeners. Map a dedicated HTTPS customer origin exclusively to the customer listener. Keep the staff API private. Never publish the local portal, local staff bypass or database.
- Configure SIGNING_ENABLED=true, PUBLIC_APP_URL=https://sign.example.com (replace with the real dedicated origin, no trailing slash), SIGNING_PORT=3012 and optionally SIGNING_HOURS (default 48, range 1–720). Omit SIGNING_LOCAL_ONLY for external use. The local launcher uses SIGNING_STAFF_ORIGIN=http://127.0.0.1:5173 for the trusted local staff portal only. For hosted staff, omit that bypass and set the same strong random SIGNING_STAFF_KEY of at least 32 characters in the private Worker secret and backend. Preserve the existing staff session gate.
- The customer URL uses /sign/# followed by a one-use token. The page removes the fragment from the current history entry. Customer POST endpoints are /sign/review, /sign/sign and /sign/correct. Staff POST endpoints under /api/signatures are generate, agreement, agreement-device, agreement-email, ack, revoke and email. Both generate and agreement stream newline-delimited JSON with 15-second keepalives. Allow streaming and disconnect propagation. Disable proxy buffering, disk spooling, caching and sensitive body logging. Keep query strings and tokens out of logs. Check proxy timeouts. A proxy sharing one source IP also shares the customer request limit.
- For Service Reports, only a digest of the random token, report fingerprint and live routing metadata are needed between requests. Each customer action rechecks the saved, allowlisted report. A change invalidates the link. A signature or correction goes directly to the waiting connection. The server waits for a one-time receipt before confirming success. There is no offline queue.
- Optional Nodemailer settings are SMTP_HOST, SMTP_PORT (587 by default or 465 for implicit TLS), SMTP_USER, SMTP_PASS and SMTP_FROM. Keep them on the backend. Without SMTP, use **Sign on Device** for reports. No paid API is required.
- To disable remote signing, set SIGNING_ENABLED=false and restart the private backend. Local report drawing remains available. New ticket creation requires remote signing. To roll back all signing UI, restore the prior app build and backend together. No database rollback or deletion is needed.

## Verification

Run npm.cmd --prefix frontend run lint and build:signing as above. From tools run node test/signing.mjs in the project's isolated staging environment with Chrome and disposable MariaDB. The test uses synthetic marks, captures test mail locally and checks ordinary saves, one-time handoff, preview, download, print, revocation and cleanup. Run npm.cmd run test:p4 and npm.cmd test in tools for the wider regressions. Never send test links to actual customers.
