$emulatorPath = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe"
Start-Process -FilePath $emulatorPath -ArgumentList "-avd", "Pixel_6", "-no-snapshot-load" -WindowStyle Hidden
Write-Host "Emulator starting..."
