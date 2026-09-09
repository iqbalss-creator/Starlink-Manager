$ErrorActionPreference = 'Continue'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $projectDir) { $projectDir = "D:\Project" }
$nodeDir = "$projectDir\nodejs"
$env:Path = "$nodeDir;" + [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
$env:PM2_HOME = "C:\Users\Lab Iqbal\.pm2"

Set-Location -Path $projectDir

& "$projectDir\start_all_services.ps1"

Write-Host "`n--- PM2 Process List ---"
& "$nodeDir\pm2.cmd" list

Write-Host "`n--- Testing Local Next.js (Port 3000) ---"
$resp3000 = curl.exe -s -i http://localhost:3000/login
Write-Host ($resp3000 -join "`n").Substring(0, [Math]::Min(300, ($resp3000 -join "`n").Length))

Write-Host "`n--- Testing Domain allstar.my.id ---"
$respDomain = curl.exe -s -i https://allstar.my.id/login
Write-Host ($respDomain -join "`n").Substring(0, [Math]::Min(300, ($respDomain -join "`n").Length))
