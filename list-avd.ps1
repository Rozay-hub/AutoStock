$emulatorPath = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe"
if (Test-Path $emulatorPath) {
    & $emulatorPath -list-avds
} else {
    Write-Host "Emulator not found at: $emulatorPath"
    # Try alternative paths
    $alt = Join-Path $env:ANDROID_HOME "emulator\emulator.exe"
    if ($env:ANDROID_HOME -and (Test-Path $alt)) {
        & $alt -list-avds
    } else {
        Write-Host "ANDROID_HOME=$env:ANDROID_HOME"
        Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_.Name }
    }
}
