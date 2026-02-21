$lines = netstat -ano | Select-String ':8081\s+.*LISTENING'
foreach ($line in $lines) {
    $parts = ($line -split '\s+')
    $pid = $parts[$parts.Length-1]
    if ($pid -match '^\d+$') {
        Write-Host "Killing PID $pid on port 8081"
        Stop-Process -Id ([int]$pid) -Force -ErrorAction SilentlyContinue
    }
}
Write-Host "Port 8081 cleared"
