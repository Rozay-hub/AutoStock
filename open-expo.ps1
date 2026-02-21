$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
# Open the Expo deep link on the emulator
& $adb -s emulator-5554 shell am start -a android.intent.action.VIEW -d "exp://192.168.0.134:8081" 2>&1
Write-Host "Launched Expo on emulator-5554"
