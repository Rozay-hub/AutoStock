# Kill all adb processes
Get-Process -Name "adb" -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "Killing adb PID $($_.Id)"
    Stop-Process -Id $_.Id -Force
}

# Kill anything on port 5037
$conns = netstat -ano | Select-String ':5037\s+.*LISTENING'
foreach ($line in $conns) {
    $parts = ($line -split '\s+')
    $pid = $parts[$parts.Length-1]
    if ($pid -match '^\d+$') {
        Write-Host "Killing PID $pid on port 5037"
        Stop-Process -Id ([int]$pid) -Force -ErrorAction SilentlyContinue
    }
}

Start-Sleep -Seconds 2

# Now try starting adb
$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
Write-Host "Starting adb..."
& $adb start-server 2>&1
Start-Sleep -Seconds 3
Write-Host "Devices:"
& $adb devices 2>&1
