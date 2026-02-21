$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
# Try localhost URL
& $adb -s emulator-5556 shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081" 2>&1
# Also reverse the port so emulator can reach host's localhost
& $adb -s emulator-5556 reverse tcp:8081 tcp:8081 2>&1
Write-Host "Done - port reversed and Expo opened"
