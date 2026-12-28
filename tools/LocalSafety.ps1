param(
    [Parameter(Mandatory=$true)][ValidateSet('Start','Stop','Watch','Backup','Monitor')][string]$Action,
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
function Start-LocalMonitor($process) {
    $ticks = $process.StartTime.ToUniversalTime().Ticks
    $arguments = '-NoProfile -NonInteractive -File "' + $PSCommandPath + '" Monitor ' + $process.Id + ' ' + $ticks
    Start-Process -FilePath "$PSHOME\powershell.exe" -WorkingDirectory $PSScriptRoot -ArgumentList $arguments -WindowStyle Hidden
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
                if (Get-LocalListener 3306) { Invoke-DatabaseCheck watch }
                else { Invoke-DatabaseCheck watch offline }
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
    $portal = Get-LocalListener 5173
    if ($portal) {
        if ($portal.Path -ne $node) { throw 'Port 5173 is occupied.' }
        $api = Get-LocalListener 3101
        if (!$api -or (Get-CimInstance Win32_Process -Filter "ProcessId=$($api.Id)").ParentProcessId -ne $portal.Id) {
            throw 'Existing portal is not paired with the local API.'
        }
    } else {
        foreach ($port in 3101,3112,3113) {
            if (Get-LocalListener $port) { throw "Port $port is already occupied." }
        }
    }
    $db = Get-LocalListener 3306
    if (!$db) {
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
        Invoke-DatabaseCheck check
        Save-Ownership $owner $db
    } else {
        Invoke-DatabaseCheck check
    }
    Test-AriaStartup
    # A running portal may have lost its database. Recheck it after bringing MariaDB up.
    if ($portal) {
        Test-Portal
        Start-LocalMonitor $portal
        Write-SafetyEvent 'Already running. No second instance started. http://127.0.0.1:5173/#dashboard'
        return
    }
    $app = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList 'local.mjs','--dev' -RedirectStandardOutput "$folder\portal.out" -RedirectStandardError "$folder\portal.err" -WindowStyle Hidden -PassThru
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
    $db = Get-LocalListener 3306
    if (!(Test-Ownership $owner $db) -or $db.Path -ne $database) {
        Write-SafetyEvent 'No launcher-owned database to stop. Other instances left alone.'
        return
    }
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
        'Backup' { Invoke-DatabaseCheck backup }
        'Watch' {
            if (Get-LocalListener 3306) { Invoke-DatabaseCheck watch }
            else { Invoke-DatabaseCheck watch offline }
        }
    }
} catch {
    Write-SafetyEvent "ALERT $Action $($_.Exception.Message)"
    exit 1
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
