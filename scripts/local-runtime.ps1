$runtimeDir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../reports/local-runtime'))

function Lock-LocalRuntime {
    New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
    try {
        [IO.File]::Open((Join-Path $runtimeDir 'runtime.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw 'Another NVTM start or stop command is running.'
    }
}

function Get-LocalProcess($record) {
    $process = Get-Process -Id $record.pid -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.startedAt) {
        $process
    }
}

function Stop-LocalService($record) {
    if (Get-LocalProcess $record) {
        # The Windows venv launcher may spawn a child inside the same process tree.
        & taskkill.exe /PID $record.pid /T /F | Out-Null
        if ($LASTEXITCODE -ne 0 -and (Get-LocalProcess $record)) {
            throw "Could not stop $($record.name) (PID $($record.pid))."
        }
    }
}

function Get-LocalState($name) {
    $path = Join-Path $runtimeDir "$name.json"
    if (Test-Path -LiteralPath $path) {
        Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    }
}

function Clear-LocalState($name) {
    $path = Join-Path $runtimeDir "$name.json"
    if (Test-Path -LiteralPath $path) {
        Set-Content -LiteralPath $path -Value 'null' -Encoding UTF8
    }
}
