$ErrorActionPreference='Stop'
$taskRoot=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$taskJdk=$env:R6_TEST_JDK_BIN
$taskClasses=Join-Path $PSScriptRoot 'classes'
$taskFixture=Join-Path $PSScriptRoot ('run-'+[DateTime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $taskClasses,$taskFixture -Force | Out-Null
$taskJson=Join-Path $taskRoot 'work/mobile-update-java-tests/lib/json-20240303.jar'
$taskSource=@(Get-ChildItem (Join-Path $PSScriptRoot 'src') -Filter '*.java' -Recurse | ForEach-Object FullName)
$taskSource+=Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/ImageExportCore.java'
$taskSource+=Join-Path $taskRoot 'mobile-app/android/src/local/r6calls/maps/ImageExportBridge.java'
& (Join-Path $taskJdk 'javac.exe') '-J-Duser.language=en' '-J-Dfile.encoding=UTF-8' '-Xlint:-options' -encoding UTF-8 --release 8 -cp $taskJson -d $taskClasses @taskSource
if($LASTEXITCODE -ne 0){throw 'Native export regression compile failed'}
& (Join-Path $taskJdk 'java.exe') -Xmx128m -cp ($taskClasses+';'+$taskJson) local.r6calls.maps.NativeExportRegression $taskRoot $taskFixture
if($LASTEXITCODE -ne 0){throw 'Native export regression failed'}
