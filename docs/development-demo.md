# iTech public demo

This is the archived demo setup. The active development Worker uses the
[network-restricted local app](development-network.md). Starting the sample
database alone does not switch the hosted app back to the demo.

Only the development Worker uses this configuration. The demo has no login.
Visitors share the sample records and can edit and delete them. Use fictitious
names, test signatures and example.invalid email addresses. All email delivery
is simulated, including the signed attachments. Refreshing the browser retains
the shared records. Restarting the demo starts a fresh sample database.

## Run locally for the development Worker

Run commands from the project root on the development PC. The local API on
port 3101 reads the opt-in marker at startup. If the marker is new, restart the
local portal for it to take effect. Keep the existing development connector
running. This setup requires the installed project dependencies and MariaDB
tools in the local XAMPP installation.

```powershell
New-Item -ItemType Directory -Force -Path tools/.stage | Out-Null
New-Item -ItemType File -Force -Path tools/.stage/demo-enabled | Out-Null
npm.cmd --prefix tools run demo
```

Run one demo process at a time. It uses port 3125 on loopback and a disposable
MariaDB instance on a separate port. The launcher prints its process ID.
For a foreground run, press Ctrl+C to stop. For a hidden run, verify the owner
of port 3125 is this project's demo.mjs before creating its stop marker.

```powershell
$demoId = (Get-NetTCPConnection -LocalPort 3125 -State Listen).OwningProcess
Get-CimInstance Win32_Process -Filter "ProcessId=$demoId" | Select-Object CommandLine
# Only after checking that this is the demo process
New-Item -ItemType File -Path "tools/.stage/stop-demo-$demoId"
```

The bridge accepts only the reserved demo host and path. It never falls back
to the regular API. If the demo stops, the public API becomes unavailable.
Removing the opt-in marker and restarting the local portal disables the bridge.
The installed tunnel service and the other hosted application are independent.

## Verification

- `npm.cmd --prefix tools run test:worker` runs the route checks and isolated regression suites.
- `npm.cmd --prefix tools run preview:worker -- --check` checks a separate local preview.
- The public demo serves `/api/health` with `X-iTech-Mode: public-demo`.
  Verify the sample customer Demo Orchard Systems before testing edits.
- Keep the target set to `itech-smart-solutions-dev` in `frontend/wrangler.dev.jsonc`.
  The GitHub integration deploys from `develop`. The limited entry point
  `worker.dev.js` remains available for the earlier health and terms-only configuration.
