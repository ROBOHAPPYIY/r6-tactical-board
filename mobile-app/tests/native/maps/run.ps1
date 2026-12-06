$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$taskJdk = $env:R6_TEST_JDK_BIN
$taskClasses = Join-Path $PSScriptRoot 'classes'
$taskFixture = Join-Path $PSScriptRoot ('run-' + [DateTime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $taskClasses,$taskFixture -Force | Out-Null
$taskJson = Join-Path $PSScriptRoot 'lib/json-20240303.jar'
$taskSource = @(Get-ChildItem (Join-Path $PSScriptRoot 'src') -Filter '*.java' -Recurse | ForEach-Object FullName)
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/UpdateCore.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/MapUpdateService.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/MapLibraryUpdate.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/BundledMapSnapshot.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/MapPartialDownload.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/UpdateHttp.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/UpdateMetadata.java'
$taskSource += Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/UpdateTask.java'
& (Join-Path $taskJdk 'javac.exe') -encoding UTF-8 --release 8 -cp $taskJson -d $taskClasses @taskSource
if ($LASTEXITCODE -ne 0) { throw 'JVM regression compile failed' }
& (Join-Path $taskJdk 'java.exe') -Xmx512m -cp ($taskClasses + ';' + $taskJson) local.r6calls.maps.NativeUpdateRegression $taskRoot $taskFixture
if ($LASTEXITCODE -ne 0) { throw 'Native regression failed' }
