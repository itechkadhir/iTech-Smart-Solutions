# Local iTech database safety

Use `Start-iTech.bat` and `Stop-iTech.bat` from the project root on this PC. Save your work before stopping. Leave the browser open or reopen [the dashboard](http://127.0.0.1:5173/#dashboard) after startup. Closing a browser tab leaves the portal running.

## Startup and shutdown

The launcher checks that the development API target is local, serializes its own startup and shutdown attempts, and checks XAMPP on loopback port 3306. It verifies the data directory, the iTech schema, essential tables and the portal health response. It refuses conflicting listeners. Avoid starting XAMPP manually while the launcher is starting. Windows shutdown and other programs are outside the launcher's control.

If the existing XAMPP server listens on all IPv4 addresses, with or without the matching IPv6 listener, both listeners must belong to the same approved XAMPP executable. The launcher checks the server PID before using it, connects over loopback and leaves shared XAMPP ownership and network settings unchanged. Any MariaDB instance started by this launcher still binds only to IPv4 loopback.

Stop requests wait for the managed API to drain and its database connections to close. For MariaDB, the launcher checks the project, process ID, start time, executable, data directory, MariaDB PID file and other connected clients. It sends a normal shutdown request only for its own database with no other client sessions. If the launcher did not start the portal or database, stop that process through its original launcher. Allow MariaDB to finish before powering off. Avoid ending mysqld.exe in Task Manager.

## Monitoring and backup

The launcher starts a single background monitor for its portal. It checks the database, MariaDB error log and API at startup and roughly every five minutes while running. It exits when the portal exits. Windows launches through `tools/local.mjs` (including `npm run dev` and `npm start` in `tools`) also attach the monitor when using the local API. Direct launches still require a running database and keep their original process ownership. Selecting an external API skips automatic local monitoring.

- Check `D:\iTech-Local-Safety\status.json` for the latest database check and its UTC timestamp. Check `safety.log` for alerts, including portal failures. No emails are sent.
- To reattach the monitor to an existing portal without restarting it, run `powershell.exe -NoProfile -File .\tools\LocalSafety.ps1 Attach` from the project root. It verifies the local portal and its API child. Repeated attachment keeps a single monitor. Confirm a new timestamp appears in `status.json` after a check.
- Each day the first successful online check creates a consistent SQL dump of the local `itech_service` database. Avoid schema changes during a backup. The restore check uses a new temporary MariaDB directory with TCP disabled. It checks every restored table and compares its count to the dump. A dated `.verified.json` file records counts and the SHA-256 digest. A missing backup, changed checksum or change in the set of tables triggers a replacement at the next check.
- The backup contains private customer records and signatures. It excludes server accounts, mail settings, application configuration and other databases. Keep this folder private. Files are access-controlled and unencrypted. No verified backups are automatically deleted. Monitor free space and keep a separate protected copy off this PC.
- For a manual check, run `powershell.exe -NoProfile -File .\tools\LocalSafety.ps1 Watch` from the project root. A verified backup for today is reused.
- For an additional verified snapshot, run `powershell.exe -NoProfile -File .\tools\LocalSafety.ps1 BackupNow`. It creates a unique SQL file and a matching `.sql.verified.json` manifest under the same safety lock. Earlier backups and the regular daily manifest stay intact.
- If startup fails, review the logs first. The launcher never repairs tables, restores into the active database or removes MariaDB recovery logs. Restore into a separate empty database and verify it before considering a recovery of active data.

This installation uses the existing local XAMPP administrative connection. If its credentials change, update the maintenance connection configuration before relying on backups again. Do not add passwords to the batch files.

Run `node test/localSafety.mjs` and `node test/safetyShutdown.mjs` from the tools directory for disposable backup, restore and shutdown checks. Run `powershell.exe -NoProfile -File test/safetyListeners.ps1` for simulated shared listener and monitoring checks.
