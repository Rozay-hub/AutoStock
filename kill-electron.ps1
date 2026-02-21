# Kill all Electron processes
Get-Process -Name "electron*" -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "Killing electron PID $($_.Id)"
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}
# Kill port 5173
$lines = netstat -ano | Select-String ':5173\s+.*LISTENING'
foreach ($line in $lines) {
    $parts = ($line -split '\s+')
    $targetPid = $parts[$parts.Length-1]
    if ($targetPid -match '^\d+$') {
        Write-Host "Killing PID $targetPid on port 5173"
        Stop-Process -Id ([int]$targetPid) -Force -ErrorAction SilentlyContinue
    }
}
Start-Sleep -Seconds 2
Write-Host "Done"
