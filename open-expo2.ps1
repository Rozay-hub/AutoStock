$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
& $adb -s emulator-5556 shell am start -a android.intent.action.VIEW -d "exp://192.168.0.134:8081" 2>&1
Write-Host "Done"
