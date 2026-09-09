# ==============================================================================
# Setup Windows Auto-Logon & Optional Auto-Lock for Starlink Manager Server
# ==============================================================================

# Ensure script runs as Administrator
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "Elevating permissions to Administrator..." -ForegroundColor Yellow
    Start-Process powershell.exe -ArgumentList "-ExecutionPolicy Bypass -NoProfile -File `"$PSCommandPath`"" -Verb RunAs
    exit
}

Clear-Host
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "     SETUP AUTO-LOGON WINDOWS SERVER (STARLINK)      " -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Skrip ini akan mengonfigurasi Windows agar otomatis login saat PC dinyalakan/listrik hidup,"
Write-Host "sehingga seluruh server (Next.js, Telegram Bot, Tunnel) langsung online tanpa perlu login manual."
Write-Host ""

# 1. Unhide netplwiz checkbox in Windows 10/11
$regPasswordLess = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device"
if (Test-Path $regPasswordLess) {
    Set-ItemProperty -Path $regPasswordLess -Name "DevicePasswordLessBuildVersion" -Value 0 -Force
    Write-Host "[OK] Checkbox Auto-Logon diaktifkan di sistem Windows." -ForegroundColor Green
}

$currentUser = $env:USERNAME
$currentDomain = $env:USERDOMAIN

Write-Host ""
Write-Host "Akun Windows terdeteksi: $currentDomain\$currentUser" -ForegroundColor Yellow
$inputUser = Read-Host "Tekan [Enter] untuk menggunakan akun '$currentUser', atau ketik nama user lain"
if ([string]::IsNullOrWhiteSpace($inputUser)) {
    $inputUser = $currentUser
}

# Prompt Password
Write-Host ""
Write-Host "Masukkan password Windows untuk akun '$inputUser':" -ForegroundColor Yellow
$password = Read-Host -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
$plainPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)

if ([string]::IsNullOrEmpty($plainPassword)) {
    Write-Host "`n[PERINGATAN] Password kosong. Jika akun Anda memang tidak memakai password," -ForegroundColor Yellow
    Write-Host "Auto-Logon akan dikonfigurasi tanpa password." -ForegroundColor Yellow
}

# Configure Winlogon Registry
$winlogonPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
Set-ItemProperty -Path $winlogonPath -Name "AutoAdminLogon" -Value "1" -Force
Set-ItemProperty -Path $winlogonPath -Name "DefaultUserName" -Value $inputUser -Force
Set-ItemProperty -Path $winlogonPath -Name "DefaultDomainName" -Value $currentDomain -Force
Set-ItemProperty -Path $winlogonPath -Name "DefaultPassword" -Value $plainPassword -Force

Write-Host ""
Write-Host "[SUKSES] Windows Auto-Logon berhasil dikonfigurasi!" -ForegroundColor Green

# Optional: Auto-Lock screen after start
Write-Host ""
Write-Host "Apakah Anda ingin PC otomatis MENGUNCI LAYAR (Lock Screen) setelah server berhasil menyala?" -ForegroundColor Cyan
Write-Host "(PC tetap login & server tetap hidup di latar belakang, tapi layar terkunci untuk keamanan fisik)"
$lockChoice = Read-Host "Ketik 'Y' untuk Aktifkan Auto-Lock, atau 'N' untuk biarkan terbuka di Desktop (Y/N)"

$startScript = "D:\Project\start_all_services.ps1"
if ($lockChoice -match "^[Yy]") {
    $content = Get-Content -Path $startScript -Raw
    if ($content -notmatch "LockWorkStation") {
        Add-Content -Path $startScript -Value "`n# Auto-lock screen after services start`nStart-Sleep -Seconds 5`nrundll32.exe user32.dll,LockWorkStation`n"
        Write-Host "[OK] Fitur Auto-Lock Screen telah ditambahkan ke start_all_services.ps1" -ForegroundColor Green
    } else {
        Write-Host "[OK] Fitur Auto-Lock Screen sudah aktif sebelumnya." -ForegroundColor Green
    }
} else {
    # Remove lock line if present
    $content = Get-Content -Path $startScript
    $filtered = $content | Where-Object { $_ -notmatch "LockWorkStation" -and $_ -notmatch "Auto-lock screen" }
    Set-Content -Path $startScript -Value $filtered
    Write-Host "[OK] Layar tidak akan dikunci otomatis (akan tetap di Desktop)." -ForegroundColor Yellow
}

# Make sure autostart is in place
& "D:\Project\setup_autostart.ps1"

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "SEMUA PENGATURAN SELESAI!" -ForegroundColor Green
Write-Host "Saat PC dinyalakan ulang / mati lampu, server akan langsung" -ForegroundColor Green
Write-Host "berjalan otomatis 100% tanpa campur tangan manual." -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green
Write-Host ""
Read-Host "Tekan [Enter] untuk keluar..."
