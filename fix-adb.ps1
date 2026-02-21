$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
Write-Host "Killing adb server..."
& $adb kill-server
Start-Sleep -Seconds 2
Write-Host "Starting adb server..."
& $adb start-server
Start-Sleep -Seconds 2
Write-Host "Checking devices..."
& $adb devices
