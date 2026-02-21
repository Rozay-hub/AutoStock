$lines = netstat -ano | Select-String ':8081\s+.*LISTENING'
foreach ($line in $lines) {
    $parts = ($line -split '\s+')
    $targetPid = $parts[$parts.Length-1]
    if ($targetPid -match '^\d+$') {
        Write-Host "Killing PID $targetPid on port 8081"
        Stop-Process -Id ([int]$targetPid) -Force -ErrorAction SilentlyContinue
    }
}
Start-Sleep -Seconds 2
# Verify
$check = netstat -ano | Select-String ':8081\s+.*LISTENING'
if ($check) { Write-Host "WARNING: Port 8081 still in use" } else { Write-Host "Port 8081 is free" }
