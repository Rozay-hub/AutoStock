$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
$maxWait = 90
$elapsed = 0
while ($elapsed -lt $maxWait) {
    $result = & $adb shell getprop sys.boot_completed 2>&1
    if ($result -match "1") {
        Write-Host "Emulator booted after $elapsed seconds"
        exit 0
    }
    Start-Sleep 5
    $elapsed += 5
    Write-Host "Waiting... ($elapsed s)"
}
Write-Host "Timeout waiting for emulator"
exit 1
