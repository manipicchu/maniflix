# KinoSync Host Launcher
# 1) Ensures local Stremio 5 streaming server (127.0.0.1:11470) is running
# 2) Starts KinoSync Host Bridge (Node.js via stremio-runtime.exe):
#    - CORS Streaming Proxy on http://127.0.0.1:11471 -> 11470
#    - Local Web App on http://127.0.0.1:8765 (unless -AppUrl is given)
# 3) Opens a free Cloudflare Quick Tunnel (trycloudflare.com -> 11471) so friends need ZERO installs

param(
    [string]$AppUrl = "",
    [int]$LocalPort = 8765,
    [int]$ProxyPort = 11471
)

$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$stremioDir = "$env:LOCALAPPDATA\Programs\Stremio"
$stremioRuntime = Join-Path $stremioDir "stremio-runtime.exe"

Write-Host "==============================================" -ForegroundColor Red
Write-Host "  ManiFlix - Stremio Watch Party (Host Mode)" -ForegroundColor Red
Write-Host "==============================================" -ForegroundColor Red

# 1. Check / start Stremio 5 streaming server (11470)
$stremioAlive = $false
try {
    $null = Invoke-WebRequest -Uri "http://127.0.0.1:11470/settings" -UseBasicParsing -TimeoutSec 2
    $stremioAlive = $true
} catch {}

if (-not $stremioAlive -and (Test-Path $stremioRuntime)) {
    Write-Host "[1/3] Stremio akis sunucusu baslatiliyor..." -ForegroundColor Yellow
    Start-Process -FilePath $stremioRuntime -ArgumentList "server.js" -WorkingDirectory $stremioDir -WindowStyle Hidden
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $null = Invoke-WebRequest -Uri "http://127.0.0.1:11470/settings" -UseBasicParsing -TimeoutSec 2
            $stremioAlive = $true
            break
        } catch {}
    }
}

if ($stremioAlive) {
    Write-Host "[1/3] Stremio sunucusu aktif (http://127.0.0.1:11470)" -ForegroundColor Green
} else {
    Write-Host "[1/3] UYARI: Stremio sunucusuna ulasilamadi. Lutfen Stremio uygulamasini ac." -ForegroundColor Red
}

# 2. Start KinoSync CORS Streaming Bridge (11471) + Local Web Server (8765)
$bridgeProc = $null
if (Test-Path $stremioRuntime) {
    $env:PROXY_PORT = "$ProxyPort"
    $env:WEB_PORT = "$LocalPort"
    $env:SERVE_WEB = if ($AppUrl) { "0" } else { "1" }
    $bridgeScript = Join-Path $projectDir "host-bridge.js"
    $bridgeProc = Start-Process -FilePath $stremioRuntime -ArgumentList "`"$bridgeScript`"" -WorkingDirectory $projectDir -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 1
    Write-Host "[2/3] KinoSync CORS Koprusu aktif (http://127.0.0.1:$ProxyPort)" -ForegroundColor Green
} else {
    Write-Host "[2/3] HATA: stremio-runtime.exe bulunamadi ($stremioRuntime)." -ForegroundColor Red
    exit 1
}

# 3. Start Cloudflare Quick Tunnel pointing to CORS Bridge (11471)
$cfExe = (Get-Command cloudflared -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $cfExe) {
    $cfExe = @("C:\Program Files (x86)\cloudflared\cloudflared.exe","C:\Program Files\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
}

$tunnelUrl = ""
$cfProc = $null
if ($cfExe) {
    Write-Host "[3/3] Ucretsiz Cloudflare Tuneli aciliyor (arkadaslarin kurulumsuz izleyebilmesi icin)..." -ForegroundColor Yellow
    $logFile = Join-Path $env:TEMP "kinosync-cloudflared.log"
    if (Test-Path $logFile) { Remove-Item $logFile -Force }
    $cfProc = Start-Process -FilePath $cfExe -ArgumentList "tunnel","--url","http://127.0.0.1:$ProxyPort","--no-autoupdate" -RedirectStandardError $logFile -WindowStyle Hidden -PassThru

    $registered = $false
    for ($i = 0; $i -lt 50; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Path $logFile) {
            $txt = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
            if (-not $tunnelUrl -and $txt -match 'https://[a-zA-Z0-9-]+\.trycloudflare\.com') {
                $tunnelUrl = $Matches[0]
            }
            if ($tunnelUrl -and $txt -match 'Registered tunnel connection') {
                $registered = $true
                break
            }
        }
    }
    if ($registered) { Start-Sleep -Seconds 3 }

    if ($tunnelUrl) {
        Write-Host "[3/3] Host Tuneli hazir: $tunnelUrl" -ForegroundColor Green
    } else {
        Write-Host "[3/3] UYARI: Tunel URL alinamadi; yerel modda devam ediliyor." -ForegroundColor Yellow
    }
} else {
    Write-Host "[3/3] cloudflared bulunamadi. Kurmak icin: winget install Cloudflare.cloudflared" -ForegroundColor Yellow
}

$targetUrl = if ($AppUrl) { $AppUrl } else { "http://127.0.0.1:$LocalPort/" }
$openUrl = if ($tunnelUrl) {
    $sep = if ($targetUrl -match '\?') { '&' } else { '?' }
    "$targetUrl${sep}tunnel=$([Uri]::EscapeDataString($tunnelUrl))"
} else {
    $targetUrl
}

Write-Host ""
Write-Host "Tarayici aciliyor: $openUrl" -ForegroundColor Cyan
Write-Host "Izleme bitince bu pencereyi kapatabilirsin (tunel ve kopru otomatik kapanir)." -ForegroundColor Gray
Start-Process $openUrl

try {
    while ($bridgeProc -and -not $bridgeProc.HasExited) {
        Start-Sleep -Seconds 2
    }
} finally {
    if ($bridgeProc -and -not $bridgeProc.HasExited) { Stop-Process -Id $bridgeProc.Id -Force -ErrorAction SilentlyContinue }
    if ($cfProc -and -not $cfProc.HasExited) { Stop-Process -Id $cfProc.Id -Force -ErrorAction SilentlyContinue }
}
