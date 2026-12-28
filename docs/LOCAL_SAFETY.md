# Local iTech database safety

Use `Start-iTech.bat` and `Stop-iTech.bat` from the project root on this PC. Save your work before stopping. Leave the browser open or reopen [the dashboard](http://127.0.0.1:5173/#dashboard) after startup. Closing a browser tab leaves the portal running.

## Startup and shutdown

The launcher checks that the development API target is local, serializes its own startup and shutdown attempts, and checks XAMPP on loopback port 3306. It verifies the data directory, the iTech schema, essential tables and the portal health response. It refuses conflicting listeners. Avoid starting XAMPP manually while the launcher is starting. Windows shutdown and other programs are outside the launcher's control.

Stop requests wait for the managed API to drain and its database connections to close. For MariaDB, the launcher checks the project, process ID, start time, executable, data directory, MariaDB PID file and other connected clients. It sends a normal shutdown request only for its own database with no other client sessions. If the launcher did not start the portal or database, stop that process through its original launcher. Allow MariaDB to finish before powering off. Avoid ending mysqld.exe in Task Manager.

## Monitoring and backup

The launcher starts a single background monitor for its portal. It checks the database, MariaDB error log and API at startup and roughly every five minutes while running. It exits when the portal exits. Direct npm commands and manual XAMPP startup bypass these batch-file protections.

- Check `D:\iTech-Local-Safety\status.json` for the latest database check and its UTC timestamp. Check `safety.log` for alerts, including portal failures. No emails are sent.
- Each day the first successful online check creates a consistent SQL dump of the local `itech_service` database. Avoid schema changes during a backup. The restore check uses a new temporary MariaDB directory with TCP disabled. It checks every restored table and compares its count to the dump. A dated `.verified.json` file records counts and the SHA-256 digest. A missing or changed backup triggers a replacement at the next check.
- The backup contains private customer records and signatures. It excludes server accounts, mail settings, application configuration and other databases. Keep this folder private. Files are access-controlled and unencrypted. No verified backups are automatically deleted. Monitor free space and keep a separate protected copy off this PC.
- For a manual check, run `powershell.exe -NoProfile -File .\tools\LocalSafety.ps1 Watch` from the project root. A verified backup for today is reused.
- If startup fails, review the logs first. The launcher never repairs tables, restores into the active database or removes MariaDB recovery logs. Restore into a separate empty database and verify it before considering a recovery of active data.

This installation uses the existing local XAMPP administrative connection. If its credentials change, update the maintenance connection configuration before relying on backups again. Do not add passwords to the batch files.

Run `node test/localSafety.mjs` and `node test/safetyShutdown.mjs` from the tools directory for disposable restore and shutdown checks.
