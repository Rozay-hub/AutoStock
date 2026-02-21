$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
Write-Host "Waiting for Pixel 6 to boot..."
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 3
    $result = & $adb shell getprop sys.boot_completed 2>&1
    if ("$result".Trim() -eq "1") {
        Write-Host "Booted!"
        # Reverse port and open Expo
        & $adb reverse tcp:8081 tcp:8081 2>&1
        & $adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081" 2>&1
        Write-Host "Expo opened on Pixel 6"
        exit 0
    }
    Write-Host "Waiting... ($i)"
}
Write-Host "Timeout"
exit 1
