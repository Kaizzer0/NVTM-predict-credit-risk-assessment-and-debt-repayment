[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts/local-runtime.ps1')

$runtimeLock = Lock-LocalRuntime
try {
    $failures = @()
    foreach ($name in 'frontend', 'backend', 'ml-service') {
        try {
            $record = Get-LocalState $name
            if ($record) {
                Stop-LocalService $record
                Clear-LocalState $name
            }
        } catch {
            $failures += $_.Exception.Message
        }
    }
    if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
    Write-Host 'NVTM local services stopped.'
} finally {
    $runtimeLock.Dispose()
}
