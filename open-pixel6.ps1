$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
# List devices to find Pixel 6
$devices = & $adb devices -l 2>&1
Write-Host $devices
# Start Pixel 6 emulator
$emulator = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe"
Start-Process -FilePath $emulator -ArgumentList '-avd','Pixel_6' -WindowStyle Hidden
Write-Host "Pixel 6 emulator starting..."
