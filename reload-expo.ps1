$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
# Send 'rr' double-tap to trigger reload in Expo Go
& $adb shell input text "rr" 2>&1
Start-Sleep -Seconds 1
Write-Host "Reload triggered"
