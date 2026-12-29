# Ticket and customer protection

The existing Delete action checks linked records before offering a final action.
Only an unlinked ticket or a customer without history can be permanently deleted.
A ticket with a saved report, receipt, delivery challan, AMC, approval request,
signature or linked quotation can only be archived. This includes drafts and
earlier quotations matched by reference and customer name.

Archiving a customer removes the profile from the register and new customer
selections. It leaves existing tickets and documents intact. A ticket already
archived still protects its customer. A customer without an explicit link is
matched to older ticket data only when the saved details identify a unique
customer. Customer Disable remains a separate operation.

Archiving a ticket removes it from active tickets, dashboard totals, normal
history lists and new quotation selections. The original number stays reserved.
Independent quotation and AMC history remains available. Restore the ticket
first to resume work on its archived documents. The archive stores the time
in UTC on the existing parent record. No child record is copied or removed.

The API checks the original version and dependencies again under a transaction.
An outdated confirmation or a request from an older client cannot remove
protected records. These protections apply to application requests. A database
administrator running direct SQL can bypass them.

## Maintenance on this PC

The local database must be running. Run these commands from the project root.
There is no public restore URL. Listing shows only record identifiers and times.
Restore exactly one record using the identifier from the list.

```powershell
node tools/archive-local.mjs list customer
node tools/archive-local.mjs list ticket
node tools/archive-local.mjs restore customer "<serial>"
node tools/archive-local.mjs restore ticket "<ticket number>"
```

A customer's earlier Disable choice survives a restore. Restoring either parent
leaves other archived records unchanged. Refresh open screens after a restore.

## Upgrading an existing local installation

Before loading the new backend, create a verified backup with
`powershell.exe -NoProfile -File .\tools\LocalSafety.ps1 BackupNow`.
Pass the resulting SQL filename alone to
`node tools/archive-local.mjs install "<backup filename>"`.
This checks a fresh verified manifest, the local XAMPP path and the application
account. It adds the two nullable timestamps and grants the application update
permission on the customer timestamp. It does not run the full database setup.
For a fresh installation the regular schema and setup already include these
fields and grants.

The five-minute monitor and backup procedure are documented in
[Local database safety](LOCAL_SAFETY.md).
