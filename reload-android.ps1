$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
# Send 'rr' key event to trigger React Native reload
& $adb shell input keyevent 82
Start-Sleep -Seconds 1
Write-Host "Reload triggered"
