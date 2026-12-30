# ManiFlix Masaustu Kurucusu (Arkadaslar icin tek tik kurulum)
# 1) Bilgisayarda Stremio veya Stremio Service yoksa hafif Stremio Service'i otomatik kurar
# 2) ManiFlix.exe masaustu uygulamasini %LOCALAPPDATA%\ManiFlix konumuna kurar
# 3) Masaustune ve Baslat Menusune kirmizi ManiFlix ikonuyla kisayol olusturur

$ErrorActionPreference = 'Stop'
$srcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installDir = Join-Path $env:LOCALAPPDATA "ManiFlix"

Write-Host "=======================================" -ForegroundColor Red
Write-Host "  ManiFlix Masaustu Uygulamasi Kurulum" -ForegroundColor Red
Write-Host "=======================================" -ForegroundColor Red

# 1. Check Stremio or Stremio Service
$hasStremio = (Test-Path "$env:LOCALAPPDATA\Programs\Stremio\stremio-runtime.exe") -or
              (Test-Path "$env:LOCALAPPDATA\Programs\StremioService\stremio-service.exe")

if (-not $hasStremio) {
    Write-Host "[1/3] Arka plan yayin motoru (Stremio Service) kuruluyor..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        try {
            winget install --id Stremio.StremioService --exact --accept-package-agreements --accept-source-agreements --silent
        } catch {
            Write-Host "Not: Stremio Service kurulumu atlandi, uygulama yine de acilacak." -ForegroundColor Yellow
        }
    } else {
        Write-Host "UYARI: winget bulunamadi. Film/dizi icin https://www.stremio.com/downloads adresinden Stremio Service kurabilirsin." -ForegroundColor Yellow
    }
} else {
    Write-Host "[1/3] Stremio yayin motoru zaten kurulu." -ForegroundColor Green
}

# 2. Copy ManiFlix desktop app files (excluding owner.flag and personal local-data!)
Write-Host "[2/3] ManiFlix dosyalari kopyalaniyor: $installDir" -ForegroundColor Yellow
New-Item -ItemType Directory -Path $installDir -Force | Out-Null

$filesToCopy = @(
    "ManiFlix.exe",
    "Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll",
    "host-bridge.js",
    "version.txt",
    "index.html",
    "styles.css",
    "app-url.txt"
)
foreach ($f in $filesToCopy) {
    $p = Join-Path $srcDir $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $installDir $f) -Force }
}
foreach ($d in @("js", "assets")) {
    $dp = Join-Path $srcDir $d
    if (Test-Path $dp) { Copy-Item $dp (Join-Path $installDir $d) -Recurse -Force }
}

# 3. Create Desktop & Start Menu shortcuts with ManiFlix icon
Write-Host "[3/3] Masaustu kisayolu olusturuluyor..." -ForegroundColor Yellow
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
Write-Host "Kurulum tamamlandi! Masaustundeki ManiFlix ikonundan acabilirsin." -ForegroundColor Green
Start-Process $exePath
