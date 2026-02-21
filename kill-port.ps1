$lines = netstat -ano | Select-String ':8081\s+.*LISTENING'
foreach ($line in $lines) {
    $parts = ($line -split '\s+')
    $targetPid = $parts[$parts.Length-1]
    if ($targetPid -match '^\d+$') {
        taskkill /PID $targetPid /F 2>$null
    }
}
