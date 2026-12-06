param([string]$Main='local.r6calls.maps.CatalogLiveProbe',[string]$Mode='')
$ErrorActionPreference='Stop'
$taskRoot=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$taskJdk=$env:R6_TEST_JDK_BIN
$taskClasses=Join-Path $PSScriptRoot 'classes'
$taskScratch=Join-Path $PSScriptRoot ('run-'+[DateTime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $taskClasses,$taskScratch -Force | Out-Null
$taskJson=Join-Path $taskRoot 'work/mobile-update-java-tests/lib/json-20240303.jar'
$taskSource=@(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Filter '*.java' -Recurse | ForEach-Object FullName)
$taskSource+=@( 'UpdateCore.java','CatalogCore.java','CatalogChanges.java','CatalogImageValidators.java','CatalogQuickImages.java','CatalogUpdateService.java','MapUpdateService.java','MapLibraryUpdate.java','BundledMapSnapshot.java','MapPartialDownload.java','UpdateHttp.java','UpdateMetadata.java','UpdateTask.java' | ForEach-Object {Join-Path $taskRoot ('mobile-app/android/src/local/r6calls/maps/'+$_)})
& (Join-Path $taskJdk 'javac.exe') -encoding UTF-8 --release 8 -cp $taskJson -d $taskClasses @taskSource
if($LASTEXITCODE -ne 0){throw 'Catalog JVM compile failed'}
& (Join-Path $taskJdk 'java.exe') -Xmx768m -cp ($taskClasses+';'+$taskJson) $Main $taskRoot $taskScratch $Mode
if($LASTEXITCODE -ne 0){throw 'Catalog JVM execution failed'}
