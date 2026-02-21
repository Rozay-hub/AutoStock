$env:ANDROID_HOME = "C:\Users\USER\AppData\Local\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Java\jdk-17"
Set-Location "c:\Users\USER\Desktop\AutoStock\apps\mobile\android"
& .\gradlew.bat assembleRelease
