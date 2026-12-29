# Development Worker and local iTech

The development Worker uses the local API on port 3101 through the existing
development VPC service. The local portal and the hosted portal share the same
records in the local iTech database. Reload an open page to see updates from
the other portal. The sample database is separate and no records are copied.

## Access

Anyone sharing the approved public IPv4 address has full staff access,
including edits, deletion, signatures and real email delivery. There is no
login. Use only a trusted network. A shared internet connection or a carrier
using shared addresses can include other users.

The local API checks the address for every hosted request. The address is
stored in the ignored file `backend/.env.network.local`. There is no automatic
approval when the network changes. To replace the allowed address with the
current network, run this in PowerShell from the project root.

```powershell
& .\tools\Allow-CurrentNetwork.ps1
```

To suspend hosted access, clear the file. The local portal stays available.

```powershell
Clear-Content -LiteralPath .\backend\.env.network.local
```

## Operation

Keep the local application, its database and the dedicated development
connector running. The installed Windows tunnel service is separate.
An unavailable connector or local app prevents the Worker from serving the
application. There is no fallback to demo data. Signing and email follow
the local application's settings. This setup does not create a separate
public signing address for off-network customers.

Use `npm.cmd --prefix tools run test:network` to test both directions of
record sharing on a disposable database. Use only the development Worker
configuration and the GitHub `develop` branch for this site.
