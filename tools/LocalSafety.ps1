param(
    [Parameter(Mandatory=$true)][ValidateSet('Start','Stop','Attach','Watch','Backup','BackupNow','Monitor')][string]$Action,
    [int]$PortalId,
    [long]$PortalStart
)
$ErrorActionPreference = 'Stop'
$folder = 'D:\iTech-Local-Safety'
$node = 'C:\Program Files\nodejs\node.exe'
$database = 'C:\xampp\mysql\bin\mysqld.exe'
$owner = Join-Path $folder 'database-owner.json'
$launcher = Join-Path $folder 'portal-owner.json'
$mutex = New-Object System.Threading.Mutex($false, 'Global\iTechLocalSafety3306')
$locked = $false
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path -LiteralPath $folder -PathType Container)) { throw "The private backup folder is missing: $folder" }

function Write-SafetyEvent($message) {
    Add-Content -LiteralPath "$folder\safety.log" -Encoding UTF8 -Value "$([DateTime]::UtcNow.ToString('o')) $message"
    Write-Host $message
}
function Invoke-DatabaseCheck([string]$operation, [string]$extra = '') {
    & $node "$PSScriptRoot\local-database.mjs" $operation $extra
    if ($LASTEXITCODE -ne 0) { throw "Local database $operation failed. See $folder\safety.log." }
}
function Get-LocalListener([int]$port) {
    $connections = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
    if (!$connections.Count) { return $null }
    if ($connections.Count -ne 1 -or $connections[0].LocalAddress -ne '127.0.0.1') {
        throw "Unexpected listener on port $port. No action taken."
    }
    return Get-Process -Id $connections[0].OwningProcess
}
function Get-DatabaseListener {
    # XAMPP's own launcher can bind both wildcard addresses to one mysqld.
    # Only our own IPv4 loopback process is ever eligible for shutdown.
    $connections = @(Get-NetTCPConnection -State Listen -LocalPort 3306 -ErrorAction SilentlyContinue)
    if (!$connections.Count) { return $null }
    $addresses = @($connections.LocalAddress)
    $shared = $addresses -contains '0.0.0.0'
    $valid = ($shared -and ($addresses.Count -eq 1 -or ($addresses.Count -eq 2 -and $addresses -contains '::'))) -or
        ($addresses.Count -eq 1 -and $addresses[0] -eq '127.0.0.1')
    if (!$valid -or @($connections.OwningProcess | Select-Object -Unique).Count -ne 1) {
        throw 'Unexpected listener on port 3306. No action taken.'
    }
    $process = Get-Process -Id $connections[0].OwningProcess
    if ($process.Path -ne $database) { throw 'Unexpected database executable on port 3306.' }
    return [pscustomobject]@{ Process=$process; Shared=$shared }
}
function Invoke-LocalWatch {
    $listener = Get-DatabaseListener
    if ($listener) { Invoke-DatabaseCheck watch $listener.Process.Id }
    else { Invoke-DatabaseCheck watch offline }
}
function Save-Ownership($path, $process) {
    @{ Id=$process.Id; Start=$process.StartTime.ToUniversalTime().Ticks.ToString(); Project=$PSScriptRoot } |
        ConvertTo-Json | Set-Content -LiteralPath $path -Encoding UTF8
}
function Test-Ownership($path, $process) {
    if (!$process -or !(Test-Path -LiteralPath $path)) { return $false }
    $saved = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
    return ($saved.Id -eq $process.Id -and $saved.Start -eq $process.StartTime.ToUniversalTime().Ticks.ToString() -and $saved.Project -eq $PSScriptRoot)
}
function Test-Portal {
    $result = Invoke-RestMethod -Uri 'http://127.0.0.1:5173/api/health' -TimeoutSec 5 -MaximumRedirection 0
    if ($result.status -ne 'ok') { throw 'Portal health check failed.' }
}
function Get-PairedPortal {
    $portal = Get-LocalListener 5173
    if (!$portal) { return $null }
    if ($portal.Path -ne $node -or ($PortalId -and $portal.Id -ne $PortalId)) {
        throw 'Port 5173 is occupied by a different application.'
    }
    $api = Get-LocalListener 3101
    if (!$api -or $api.Path -ne $node -or (Get-CimInstance Win32_Process -Filter "ProcessId=$($api.Id)").ParentProcessId -ne $portal.Id) {
        throw 'Existing portal is not paired with the local API.'
    }
    return $portal
}
function Test-AriaStartup {
    # A missing checkpoint log can allow one startup and fail at the next restart.
    $lines = @(Get-Content -LiteralPath 'C:\xampp\mysql\data\mysql_error.log' -Tail 512)
    for ($i = $lines.Count - 1; $i -ge 0; $i--) {
        if ($lines[$i] -match 'Starting MariaDB') { break }
        if ($lines[$i] -match 'Cannot find checkpoint record|\[ERROR\].*(aria_log|Aria engine|Aria recovery)') {
            throw 'MariaDB reported an Aria log problem during this startup. Check mysql_error.log before using the database.'
        }
    }
}
function Test-ActiveMonitor($process) {
    $running = $null
    if (![System.Threading.Mutex]::TryOpenExisting("Global\iTechMonitor-$($process.Id)", [ref]$running)) { return $false }
    $running.Dispose()
    return $true
}
function Start-LocalMonitor($process) {
    if (Test-ActiveMonitor $process) { return }
    $ticks = $process.StartTime.ToUniversalTime().Ticks
    $arguments = '-NoProfile -NonInteractive -File "' + $PSCommandPath + '" Monitor ' + $process.Id + ' ' + $ticks
    $shell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $watcher = Start-Process -FilePath $shell -WorkingDirectory $PSScriptRoot -ArgumentList $arguments -WindowStyle Hidden -PassThru
    # Check for the monitor's mutex before reporting success.
    for ($i=0; $i -lt 100; $i++) {
        if (Test-ActiveMonitor $process) { return }
        if ($watcher.HasExited) { break }
        Start-Sleep -Milliseconds 100
    }
    throw 'Could not confirm the local safety monitor started. Check safety.log.'
}
function Invoke-LocalMonitor {
    $portal = Get-Process -Id $PortalId -ErrorAction Stop
    if ($portal.StartTime.ToUniversalTime().Ticks -ne $PortalStart -or $portal.Path -ne $node) { return }
    $single = New-Object System.Threading.Mutex($false, "Global\iTechMonitor-$PortalId")
    try {
        try { $acquired = $single.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $acquired = $true }
        if (!$acquired) { return }
        Write-SafetyEvent "Monitor active for portal $PortalId."
        do {
            try {
                try { $held = $mutex.WaitOne(60000) } catch [System.Threading.AbandonedMutexException] { $held = $true }
                if (!$held) { throw 'Check delayed by another operation.' }
                if ($portal.HasExited) { break }
                Invoke-LocalWatch
                Test-Portal
            } catch {
                Write-SafetyEvent "ALERT monitor $($_.Exception.Message)"
            } finally {
                if ($held) { $mutex.ReleaseMutex() }
            }
        } while (!$portal.WaitForExit(300000))
    } finally {
        if ($acquired) { $single.ReleaseMutex() }
        $single.Dispose()
    }
}
function Start-Portal {
    Invoke-DatabaseCheck target
    $portal = Get-PairedPortal
    if (!$portal) {
        foreach ($port in 3101,3112,3113) {
            if (Get-LocalListener $port) { throw "Port $port is already occupied." }
        }
    }
    $running = Get-DatabaseListener
    if (!$running) {
        $existing = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe' OR Name='mariadbd.exe'" |
            Where-Object { $_.ExecutablePath -eq $database -or !$_.CommandLine -or $_.CommandLine -match 'xampp[\\/]mysql' }
        if ($existing) { throw 'XAMPP is starting or unavailable. Refusing a second database process.' }
        $db = Start-Process -FilePath $database -WorkingDirectory 'C:\xampp' -ArgumentList '--defaults-file=C:\xampp\mysql\bin\my.ini','--standalone','--bind-address=127.0.0.1' -WindowStyle Hidden -PassThru
        for ($i=0; $i -lt 40; $i++) {
            if ($db.HasExited) { throw 'Database startup failed. Inspect mysql_error.log.' }
            $listener = Get-LocalListener 3306
            if ($listener) { break }
            Start-Sleep -Milliseconds 500
        }
        if ($listener.Id -ne $db.Id) { throw 'Database startup could not be confirmed.' }
        Invoke-DatabaseCheck check $db.Id
        Save-Ownership $owner $db
    } else {
        Invoke-DatabaseCheck check $running.Process.Id
        if ($running.Shared) { Write-SafetyEvent 'Using shared XAMPP over loopback. Its configuration and lifecycle remain external.' }
    }
    Test-AriaStartup
    # A running portal may have lost its database. Recheck it after bringing MariaDB up.
    if ($portal) {
        Test-Portal
        Start-LocalMonitor $portal
        Write-SafetyEvent 'Already running. No second instance started. http://127.0.0.1:5173/#dashboard'
        return
    }
    $app = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList 'local.mjs','--dev','--launcher-monitor' -RedirectStandardOutput "$folder\portal.out" -RedirectStandardError "$folder\portal.err" -WindowStyle Hidden -PassThru
    Save-Ownership $launcher $app
    for ($i=0; $i -lt 60; $i++) {
        if ($app.HasExited) { throw 'Portal startup failed. Inspect portal.err.' }
        if ((Get-LocalListener 5173).Id -eq $app.Id) {
            Test-Portal
            Start-LocalMonitor $app
            Write-SafetyEvent 'Local app ready. http://127.0.0.1:5173/#dashboard'
            return
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'Timed out waiting for the local portal.'
}
function Stop-Portal {
    $portal = Get-LocalListener 5173
    if ($portal) {
        if (!(Test-Ownership $launcher $portal) -or $portal.Path -ne $node) {
            throw 'This portal was started separately. Leaving it running.'
        }
        $marker = Join-Path $PSScriptRoot ".stage\stop-$($portal.Id)"
        New-Item -ItemType Directory -Force -Path "$PSScriptRoot\.stage" | Out-Null
        New-Item -ItemType File -Force -Path $marker | Out-Null
        if (!$portal.WaitForExit(60000)) { throw 'Waiting for pending requests. Database left running.' }
        Remove-Item -LiteralPath $marker -ErrorAction SilentlyContinue
    }
    $running = Get-DatabaseListener
    if (!$running -or $running.Shared -or !(Test-Ownership $owner $running.Process)) {
        Write-SafetyEvent 'No launcher-owned database to stop. Other instances left alone.'
        return
    }
    $db = $running.Process
    if ((Get-LocalListener 3101) -or (Get-LocalListener 5173)) { throw 'Another app is still running.' }
    Invoke-DatabaseCheck shutdown $db.Id
    if (!$db.WaitForExit(45000)) { throw 'Shutdown still pending. No forced stop attempted.' }
    Write-SafetyEvent 'Local database stopped cleanly.'
}
try {
    if ($Action -eq 'Monitor') { Invoke-LocalMonitor; return }
    try { $locked = $mutex.WaitOne(60000) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another local safety operation is busy.' }
    switch ($Action) {
        'Start' { Start-Portal }
        'Stop' { Stop-Portal }
        'Attach' {
            $portal = Get-PairedPortal
            if (!$portal) { throw 'No local portal is running.' }
            Test-Portal
            Start-LocalMonitor $portal
            Write-SafetyEvent "Monitoring confirmed for existing portal $($portal.Id)."
        }
        { $_ -in 'Backup','BackupNow' } {
            $running = Get-DatabaseListener
            if (!$running) { throw 'Local database is offline.' }
            $operation = if ($Action -eq 'BackupNow') { 'backup-now' } else { 'backup' }
            Invoke-DatabaseCheck $operation $running.Process.Id
        }
        'Watch' { Invoke-LocalWatch }
    }
} catch {
    Write-SafetyEvent "ALERT $Action $($_.Exception.Message)"
    exit 1
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
