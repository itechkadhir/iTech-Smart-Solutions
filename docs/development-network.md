# Development Worker and local iTech

The development Worker uses the local API on port 3101 through the existing
development VPC service. The local portal and the hosted portal share the same
records in the local iTech database. Reload an open page to see updates from
the other portal. The sample database is separate and no records are copied.

## Access

The development staff portal has no login. The local API reads the ignored
file `backend/.env.network.local` on every hosted request.

- `all-networks` allows any internet user to view customer records and
  signatures, edit or delete data, and send real email through the app.
- A single IP address limits the same access to everyone sharing that address.
- A missing, blank or invalid setting blocks hosted staff access.

To restrict access to this network's current public IPv4 address again,
run this in PowerShell from the project root. Changes take effect immediately.

```powershell
& .\tools\Allow-CurrentNetwork.ps1
```

To suspend hosted access, clear the file. The local portal stays available.

```powershell
Clear-Content -LiteralPath .\backend\.env.network.local
```

## Deployment boundaries

| Development site | Configuration in `frontend/` | Entry point | Private service |
| --- | --- | --- | --- |
| Staff | `wrangler.dev.jsonc` | `worker.network.js` | `BACKEND` to the local API on 3101 |
| Customer signing | `wrangler.signing.jsonc` | `worker.signing.js` | `SIGNING` to the customer listener on 3113 |

The staff build on GitHub branch `develop` serves `frontend/dist` through
`itech-smart-solutions-dev`. The signing Worker `itech-sign-dev` has a separate
release and serves customer requests through its private service. A staff
build does not update that Worker or restart the local API. Check the
development account, service destinations and Worker name before release.
The archived demo and local preview use different entry points.

### Fresh checkout

1. Install locked dependencies with `npm ci` in each of `backend`, `frontend`
   and `tools`. From the root run `npm --prefix frontend run build` and
   `npm --prefix frontend run build:signing`. The latter builds the local
   signing pages under `frontend/tmp/signing`.
   Run `npm --prefix tools run check:deployment` to compare both sets of
   generated files against the source without overwriting either build.
   Repeat this check after changes to shared code. Retain older hashed
   assets when refreshing an active customer site.
2. Run `npm --prefix tools run test:network` with local XAMPP tools available.
   This checks the Worker configurations, customer routes and staff bridge
   with synthetic records and no live connector.
3. Provision local database and mail settings separately as described in
   [the backend guide](../backend/README.md). Leave hosted staff access
   disabled until a network policy has been chosen. For remote signing use
   `AGREEMENT_PUBLIC_URL=https://itech-sign-dev.nitheenkumar042.workers.dev`
   in `backend/.env.signing.local` only after confirming the customer service.
   Restart the local app for signing or backend code changes.
4. Never commit database passwords, sender credentials, connector tokens,
   private network settings or local environment files. The configuration
   files identify development resources. They do not provision the services
   or supply credentials.

## Operation

Keep the local application, its database and the dedicated development
connector running. The installed Windows tunnel service is separate.
An unavailable connector or local app prevents the Worker from serving the
application. There is no fallback to demo data. The separate customer
signing site still requires a valid invitation to review or sign a document.

Use `npm.cmd --prefix tools run test:network` to test both directions of
record sharing on a disposable database. Use only the development Worker
configuration and the GitHub `develop` branch for this site.
