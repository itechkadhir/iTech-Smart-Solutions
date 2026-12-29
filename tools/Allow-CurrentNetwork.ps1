$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$target = Join-Path $project 'backend\.env.network.local'
$domain = 'itech-smart-solutions-dev.nitheenkumar042.workers.dev'
$config = Get-Content -LiteralPath (Join-Path $project 'frontend\wrangler.dev.jsonc') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($config.name -ne 'itech-smart-solutions-dev' -or $config.main -ne './worker.network.js') {
    throw 'Expected the network-restricted development Worker.'
}
git -C $project check-ignore --quiet -- backend/.env.network.local
if ($LASTEXITCODE -ne 0) { throw 'The local network file must be excluded from Git.' }

# Pin one IPv4 address only. A network change must never grant access automatically.
$trace = (& curl.exe -4 --proto '=https' --max-time 12 --fail --silent --show-error "https://$domain/cdn-cgi/trace" | Out-String)
if ($LASTEXITCODE -ne 0 -or $trace -notmatch "(?m)^h=$([regex]::Escape($domain))\r?$" -or
    $trace -notmatch '(?m)^ip=((?:[0-9]{1,3}\.){3}[0-9]{1,3})\r?$') {
    throw 'Could not verify the public IPv4 address. No settings changed.'
}
$address = [ipaddress]::Parse($Matches[1])
if ($address.AddressFamily -ne 'InterNetwork' -or [ipaddress]::IsLoopback($address)) {
    throw 'Unexpected address. No settings changed.'
}
[System.IO.File]::WriteAllText($target, $address.ToString(), [System.Text.Encoding]::ASCII)
Write-Output 'Pinned the current public IPv4 address locally.'
