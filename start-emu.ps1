$emuPath = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe"
Write-Host "Emulator path: $emuPath"
Write-Host "Exists: $(Test-Path $emuPath)"
Start-Process -FilePath $emuPath -ArgumentList '-avd','Medium_Phone_API_36.1' -WindowStyle Hidden
Write-Host "Emulator started"
