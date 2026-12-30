# ManiFlix Masaustu Kurucusu (Tek tik kurulum / guncelleme)
# - Calisan ManiFlix.exe varsa kapatir
# - Stremio Service veya WebView2 Runtime eksikse kurar
# - js/ ve assets/ klasorlerini js\js ic ice kopyalamadan temizce gunceller (local-data korunur!)
# - Masaustu ve Baslat Menusune kirmizi ManiFlix ikonuyla kisayol olusturur

$ErrorActionPreference = 'Stop'
$srcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installDir = Join-Path $env:LOCALAPPDATA "ManiFlix"

Write-Host "=======================================" -ForegroundColor Red
Write-Host "  ManiFlix Masaustu Uygulamasi Kurulum" -ForegroundColor Red
Write-Host "=======================================" -ForegroundColor Red

# 0. Stop any running ManiFlix instance cleanly before overwriting files
$running = Get-Process -Name "ManiFlix" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "[0/4] Acik ManiFlix kapatiliyor..." -ForegroundColor Yellow
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

# 1. Check WebView2 Runtime
$wv2Keys = @(
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
)
$hasWebView2 = $false
foreach ($k in $wv2Keys) {
    if (Test-Path $k) { $hasWebView2 = $true; break }
}
if (-not $hasWebView2) {
    Write-Host "[1/4] WebView2 Runtime kuruluyor..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Microsoft.EdgeWebView2Runtime --exact --accept-package-agreements --accept-source-agreements --silent
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Not: WebView2 kurulumu atlandi (kod $LASTEXITCODE)." -ForegroundColor Yellow
        }
    }
} else {
    Write-Host "[1/4] WebView2 Runtime hazir." -ForegroundColor Green
}

# 2. Check Stremio or Stremio Service across all known Windows install paths
$stremioPaths = @(
    "$env:LOCALAPPDATA\Programs\Stremio\stremio-runtime.exe",
    "$env:LOCALAPPDATA\Programs\StremioService\stremio-service.exe",
    "$env:LOCALAPPDATA\Programs\Stremio Service\stremio-service.exe",
    "$env:LOCALAPPDATA\StremioService\stremio-service.exe",
    "$env:LOCALAPPDATA\Programs\LNV\Stremio-4\stremio-runtime.exe",
    "$env:ProgramFiles\StremioService\stremio-service.exe",
    "${env:ProgramFiles(x86)}\StremioService\stremio-service.exe"
)
$hasStremio = ($stremioPaths | Where-Object { Test-Path $_ } | Select-Object -First 1) -ne $null

if (-not $hasStremio) {
    Write-Host "[2/4] Arka plan yayin motoru (Stremio Service) kuruluyor..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Stremio.StremioService --exact --accept-package-agreements --accept-source-agreements --silent
        if ($LASTEXITCODE -ne 0) {
            Write-Host "UYARI: Stremio Service winget ile kurulamadi (kod $LASTEXITCODE). Google ve YouTube yine de calisir; film/dizi icin https://www.stremio.com/downloads adresinden Stremio Service kurabilirsin." -ForegroundColor Yellow
        }
    } else {
        Write-Host "UYARI: winget bulunamadi. Film/dizi icin https://www.stremio.com/downloads adresinden Stremio Service kurabilirsin." -ForegroundColor Yellow
    }
} else {
    Write-Host "[2/4] Stremio yayin motoru zaten kurulu." -ForegroundColor Green
}

# 3. Copy ManiFlix desktop app files cleanly (fixes js\js nesting bug, preserves local-data!)
Write-Host "[3/4] ManiFlix dosyalari kopyalaniyor: $installDir" -ForegroundColor Yellow
New-Item -ItemType Directory -Path $installDir -Force | Out-Null

$filesToCopy = @(
    "ManiFlix.exe",
    "Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll",
    "host-bridge.js",
    "version.txt",
    "version.json",
    "index.html",
    "styles.css"
)
foreach ($f in $filesToCopy) {
    $p = Join-Path $srcDir $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $installDir $f) -Force }
}

foreach ($d in @("js", "assets")) {
    $srcSub = Join-Path $srcDir $d
    $dstSub = Join-Path $installDir $d
    if (Test-Path $srcSub) {
        if (Test-Path $dstSub) { Remove-Item $dstSub -Recurse -Force -ErrorAction SilentlyContinue }
        Copy-Item $srcSub $dstSub -Recurse -Force
    }
}

# 4. Create Desktop & Start Menu shortcuts with ManiFlix icon
Write-Host "[4/4] Masaustu kisayolu olusturuluyor..." -ForegroundColor Yellow
$exePath = Join-Path $installDir "ManiFlix.exe"
$icoPath = Join-Path $installDir "assets\maniflix.ico"
$wsh = New-Object -ComObject WScript.Shell

$desktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "ManiFlix.lnk"
$sc = $wsh.CreateShortcut($desktopLnk)
$sc.TargetPath = $exePath
$sc.WorkingDirectory = $installDir
if (Test-Path $icoPath) { $sc.IconLocation = "$icoPath,0" }
$sc.Description = "ManiFlix"
$sc.Save()

$startMenuLnk = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\ManiFlix.lnk"
$sc2 = $wsh.CreateShortcut($startMenuLnk)
$sc2.TargetPath = $exePath
$sc2.WorkingDirectory = $installDir
if (Test-Path $icoPath) { $sc2.IconLocation = "$icoPath,0" }
$sc2.Description = "ManiFlix"
$sc2.Save()

Write-Host ""
Write-Host "Kurulum tamamlandi! ManiFlix aciliyor..." -ForegroundColor Green
Start-Process -FilePath $exePath -WorkingDirectory $installDir
