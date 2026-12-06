$ErrorActionPreference='Stop'
$taskRoot=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$taskJdk=$env:R6_TEST_JDK_BIN
$taskClasses=Join-Path $PSScriptRoot 'classes'
$taskScratch=Join-Path $PSScriptRoot ('run-'+[DateTime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $taskClasses,$taskScratch -Force | Out-Null
$taskJson=Join-Path $taskRoot 'work/mobile-update-java-tests/lib/json-20240303.jar'
$taskSource=@(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Filter '*.java' -Recurse | ForEach-Object FullName)
$taskSource+=Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/TacticalBackupBridge.java'
& (Join-Path $taskJdk 'javac.exe') '-J-Duser.language=en' -encoding UTF-8 --release 8 -cp $taskJson -d $taskClasses @taskSource
if($LASTEXITCODE -ne 0){throw 'Backup JVM compile failed'}
& (Join-Path $taskJdk 'java.exe') -Xmx256m -cp ($taskClasses+';'+$taskJson) local.r6calls.maps.BackupNativeRegression $taskRoot $taskScratch
if($LASTEXITCODE -ne 0){throw 'Backup JVM regression failed'}
