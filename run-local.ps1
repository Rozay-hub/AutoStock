param(
  [string]$ApiUrl = 'http://localhost:3000'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoRoot

# Quick DB availability check
$tcp = New-Object System.Net.Sockets.TcpClient
try {
  $iar = $tcp.BeginConnect('127.0.0.1', 5432, $null, $null)
  $ok = $iar.AsyncWaitHandle.WaitOne(1500, $false)
  if (-not ($ok -and $tcp.Connected)) {
    Write-Host 'Postgres is not reachable on 127.0.0.1:5432. Start Postgres first, then rerun this script.' -ForegroundColor Yellow
    exit 1
  }
} finally {
  $tcp.Close()
}

Write-Host 'Building shared packages...' -ForegroundColor Cyan
cmd /c npm run build:packages
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Failed to build shared packages.' -ForegroundColor Red
  exit $LASTEXITCODE
}

$apiCmd = "cd /d `"$repoRoot`" && set DB_HOST=localhost && set DB_PORT=5432 && set DB_USER=autostock_user && set DB_PASSWORD=autostock_pass && set DB_NAME=autostock_dev && set JWT_SECRET=autostock-access-local-dev-secret && set PORT=3000 && npm run dev:api"
$desktopCmd = "cd /d `"$repoRoot`" && set AUTOSTOCK_API_URL=$ApiUrl && npm run dev:desktop"

Write-Host 'Starting API in a new terminal...' -ForegroundColor Cyan
Start-Process cmd.exe -ArgumentList '/k', $apiCmd

Write-Host 'Starting Desktop in a new terminal...' -ForegroundColor Cyan
Start-Process cmd.exe -ArgumentList '/k', $desktopCmd

Write-Host 'Launched. Keep both terminal windows open while testing.' -ForegroundColor Green
