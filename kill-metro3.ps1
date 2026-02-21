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
Write-Host "Done"
