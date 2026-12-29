# Extract only the helper functions under test. No live listeners, databases or portal processes.
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot '..\LocalSafety.ps1'
$errors = $null
$source = [System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$null,[ref]$errors)
if ($errors) { throw $errors[0] }
$helpers = 'Get-LocalListener','Get-DatabaseListener','Get-PairedPortal','Invoke-LocalWatch','Invoke-LocalMonitor','Stop-Portal','Test-ActiveMonitor','Start-LocalMonitor'
foreach ($function in $source.FindAll({
    param($element)
    $element -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $helpers -contains $element.Name
}, $false)) {
    . ([scriptblock]::Create($function.Extent.Text))
}
$node = 'fake-node'
$database = 'fake-mysqld'
$binary = $database
$db = 1234
$PortalId = $PID
$started = [DateTime]::UtcNow
$PortalStart = $started.Ticks
$portal = [pscustomobject]@{ Id=$PortalId; StartTime=$started; Path=$node; HasExited=$false; Checks=0 }
$portal | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
    param([int]$ms)
    if ($ms -ne 300000) { throw 'Wrong monitor interval' }
    $this.Checks++
    return $this.Checks -ge 2
}
$checks = New-Object 'System.Collections.Generic.List[string]'
function Get-Process($Id) {
    if ($Id -eq $PortalId) { return $portal }
    if ($Id -eq $db) { return [pscustomobject]@{Id=$db; Path=$binary} }
    if ($Id -eq 2222) { return [pscustomobject]@{Id=2222; Path=$node} }
    throw 'Unknown fixture process'
}
function Get-NetTCPConnection($State, $LocalPort, $ErrorAction) {
    if ($LocalPort -eq 3306) { return $listeners }
    if ($running -and $LocalPort -eq 5173) { return [pscustomobject]@{OwningProcess=$PortalId; LocalAddress=$portalAddress} }
    if ($running -and $LocalPort -eq 3101) { return [pscustomobject]@{OwningProcess=2222; LocalAddress='127.0.0.1'} }
}
function Get-CimInstance($Class, $Filter) { return [pscustomobject]@{ParentProcessId=$parent} }
function Invoke-DatabaseCheck($action, $extra) { $checks.Add("$action $extra") }
function Start-Process { throw 'Unexpected process launch' }
function Test-Portal { $checks.Add('health') }
function Write-SafetyEvent($message) { if ($message -match '^ALERT') { throw $message } }
function Test-Ownership { throw 'Shared database reached the ownership path' }
function Assert-Rejected([scriptblock]$test, $message) {
    try { & $test } catch {
        if ($_.Exception.Message -notmatch $message) { throw }
        return
    }
    throw "Expected rejection for $message"
}

$listeners = @()
Invoke-LocalWatch
$listeners = @([pscustomobject]@{OwningProcess=$db; LocalAddress='127.0.0.1'})
if ((Get-DatabaseListener).Shared) { throw 'Loopback unexpectedly marked shared' }
Invoke-LocalWatch
$listeners[0].LocalAddress='0.0.0.0'
if (!(Get-DatabaseListener).Shared) { throw 'IPv4 wildcard not marked shared' }
$listeners += [pscustomobject]@{OwningProcess=$db; LocalAddress='::'}
if (!(Get-DatabaseListener).Shared) { throw 'Dual listeners not marked shared' }
Stop-Portal
$listeners[1].OwningProcess=6789
Assert-Rejected { Invoke-LocalWatch } 'Unexpected listener'
$listeners[1].OwningProcess=$db
$binary = 'other-database'
Assert-Rejected { Invoke-LocalWatch } 'Unexpected database executable'
$binary = $database
$running = $true
$portalAddress = '0.0.0.0'
Assert-Rejected { Get-PairedPortal } 'Unexpected listener'
$portalAddress = '127.0.0.1'
$parent = 0
Assert-Rejected { Get-PairedPortal } 'not paired'
$parent = $PortalId
if ((Get-PairedPortal).Id -ne $PortalId) { throw 'Pairing failed' }
$existing = New-Object System.Threading.Mutex($false, "Global\iTechMonitor-$PortalId")
try { Start-LocalMonitor $portal } finally { $existing.Dispose() }
$mutex = New-Object System.Threading.Mutex($false)
try { Invoke-LocalMonitor } finally { $mutex.Dispose() }
if (($checks -join ',') -ne "watch offline,watch $db,watch $db,health,watch $db,health") {
    throw "Unexpected operations $checks"
}
Write-Host 'PASS shared XAMPP left running, unexpected listeners rejected and five-minute checks repeated'
