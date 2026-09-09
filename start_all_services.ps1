$ErrorActionPreference = 'Continue'
$projectDir = "D:\Project"
$nodeDir = "$projectDir\nodejs"
$env:Path = "$nodeDir;" + [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
$env:PM2_HOME = "C:\Users\Lab Iqbal\.pm2"

Set-Location -Path $projectDir

# Auto-create .env.local from .env.example if missing
if (-not (Test-Path "$projectDir\.env.local") -and (Test-Path "$projectDir\.env.example")) {
    Copy-Item "$projectDir\.env.example" "$projectDir\.env.local" -Force
}

$pm2 = "$nodeDir\pm2.cmd"
$node = "$nodeDir\node.exe"

# 1. Query current PM2 status
$rawJson = & $pm2 jlist 2>$null
$procs = @()
if ($rawJson) {
    try { $procs = @($rawJson | ConvertFrom-Json) } catch {}
}

# 2. Resurrect only if PM2 list is completely empty
if ($procs.Count -eq 0) {
    Write-Host "Resurrecting PM2 processes..."
    & $pm2 resurrect 2>$null
    Start-Sleep -Seconds 2
    $rawJson = & $pm2 jlist 2>$null
    if ($rawJson) {
        try { $procs = @($rawJson | ConvertFrom-Json) } catch {}
    }
}

# 3. Clean any duplicate instances across all names
$namesSeen = @{}
foreach ($proc in $procs) {
    if ($namesSeen.ContainsKey($proc.name)) {
        Write-Host "Deleting duplicate instance ID $($proc.pm_id) ($($proc.name))..."
        & $pm2 delete $proc.pm_id 2>$null
    } else {
        $namesSeen[$proc.name] = $proc.pm_id
    }
}

# 4. Refresh procs after deduplication
$rawJson = & $pm2 jlist 2>$null
$procs = @()
if ($rawJson) {
    try { $procs = @($rawJson | ConvertFrom-Json) } catch {}
}

$desired = @(
    @{ Name = "starlink-manager"; Script = "$projectDir\node_modules\next\dist\bin\next"; Args = "start -p 3000"; Interpreter = $null },
    @{ Name = "telegram-bot"; Script = "$projectDir\telegram_bot.js"; Args = $null; Interpreter = $node },
    @{ Name = "tunnel-daemon"; Script = "$projectDir\tunnel_daemon.js"; Args = $null; Interpreter = $node }
)

foreach ($item in $desired) {
    $matched = $procs | Where-Object { $_.name -eq $item.Name } | Select-Object -First 1

    if (-not $matched) {
        Write-Host "Starting $($item.Name)..."
        if ($item.Interpreter) {
            & $pm2 start $item.Script --name $item.Name --interpreter $item.Interpreter
        } elseif ($item.Args) {
            & $pm2 start $item.Script --name $item.Name -- $item.Args.Split(' ')
        } else {
            & $pm2 start $item.Script --name $item.Name
        }
    } elseif ($matched.pm2_env.status -ne "online") {
        Write-Host "Restarting $($item.Name)..."
        & $pm2 restart $matched.pm_id
    } else {
        Write-Host "$($item.Name) is online (PID: $($matched.pid))."
    }
}

& $pm2 save --force
Write-Host "`nAll services verified and PM2 state saved."

# Auto-lock screen after services start
Start-Sleep -Seconds 5
rundll32.exe user32.dll,LockWorkStation

