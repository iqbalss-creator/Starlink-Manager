$ErrorActionPreference = 'Continue'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $projectDir) { $projectDir = "D:\Project" }
$nodeDir = "$projectDir\nodejs"
$env:Path = "$nodeDir;" + [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
$env:PM2_HOME = "C:\Users\Lab Iqbal\.pm2"

Set-Location -Path $projectDir

& "$projectDir\start_all_services.ps1"
