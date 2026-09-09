$ErrorActionPreference = 'Continue'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $projectDir) { $projectDir = "D:\Project" }
$vbsPath = "$projectDir\start_all_services.vbs"

# 1. Setup User Startup Folder (Auto-start on User Logon without admin rights)
$startupFolder = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Startup)
Copy-Item -Path $vbsPath -Destination "$startupFolder\StarlinkServices.vbs" -Force
Write-Host "1. Windows Startup folder configured: $startupFolder\StarlinkServices.vbs"

# 2. Setup HKCU Run Registry Key
Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "StarlinkServices" -Value "wscript.exe `"$vbsPath`""
Write-Host "2. Registry HKCU Run key configured successfully."

# 3. Try to register Task Scheduler if running with administrator rights
try {
    $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`""
    $triggerAtLogon = New-ScheduledTaskTrigger -AtLogOn
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName "StarlinkManagerServices" -Action $action -Trigger $triggerAtLogon -Settings $settings -Force -ErrorAction Stop
    Write-Host "3. Task Scheduler 'StarlinkManagerServices' registered."
} catch {
    Write-Host "3. Task Scheduler registration note: Running as standard user (Startup folder & HKCU Run already active)."
}

Write-Host "`nAuto-start configuration complete!"
