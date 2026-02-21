$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
Write-Host "Waiting for emulator to boot..."
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 3
    $result = & $adb shell getprop sys.boot_completed 2>&1
    if ($result -match "1") {
        Write-Host "Emulator booted!"
        exit 0
    }
    Write-Host "Still waiting... ($i)"
}
Write-Host "Timeout waiting for emulator"
exit 1
