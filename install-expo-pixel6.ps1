$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"

# Check devices
Write-Host "Devices:"
& $adb devices -l 2>&1

# Use npx expo to install and open on the device
Write-Host "Opening via Expo CLI..."
Set-Location "C:\Users\USER\Desktop\AutoStock\apps\mobile"
# Press 'a' to open on Android - but we can just use the --android flag
# Since metro is already running, let's just install expo-go manually
npx expo install:android 2>&1
