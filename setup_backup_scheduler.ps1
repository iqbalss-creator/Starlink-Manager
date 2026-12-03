$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $projectDir) { $projectDir = "D:\Project" }

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -File `"$projectDir\backup_server.ps1`""
$trigger = New-ScheduledTaskTrigger -Daily -At "02:00"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

try {
    # Coba dengan SYSTEM, jika gagal gunakan user saat ini
    try {
        $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
        Register-ScheduledTask -TaskName "StarlinkManagerAutoBackup" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -ErrorAction Stop
        Write-Host "Auto-backup scheduled task 'StarlinkManagerAutoBackup' registered successfully as SYSTEM (Daily at 02:00 AM)."
    } catch {
        Register-ScheduledTask -TaskName "StarlinkManagerAutoBackup" -Action $action -Trigger $trigger -Settings $settings -Force -ErrorAction Stop
        Write-Host "Auto-backup scheduled task 'StarlinkManagerAutoBackup' registered successfully for current user (Daily at 02:00 AM)."
    }
} catch {
    Write-Host "Task registration failed: $($_.Exception.Message)"
}
