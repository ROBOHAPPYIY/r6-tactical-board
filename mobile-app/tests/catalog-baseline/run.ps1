[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$JsonJarPath,
    [ValidateSet('Android','JSON-java')][string]$Flavor='Android',
    [string]$JdkPath='',
    [string]$OutputPath=''
)
$ErrorActionPreference='Stop'
$taskProject=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if(-not $JdkPath){$JdkPath=$env:JAVA_HOME}
if(-not $JdkPath){throw 'Provide -JdkPath pointing to a JDK with javac and java.'}
$taskJar=(Resolve-Path -LiteralPath $JsonJarPath).Path
$taskRun=Join-Path ([IO.Path]::GetTempPath()) ('r6-catalog-baseline-'+[Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $taskRun -Force | Out-Null
$taskFixtures=Join-Path $taskRun 'fixtures.json'
if(-not $OutputPath){$OutputPath=Join-Path $taskRun 'regression.json'}
$OutputPath=[IO.Path]::GetFullPath($OutputPath)
New-Item -ItemType Directory -Path (Split-Path -Parent $OutputPath) -Force | Out-Null
& node (Join-Path $PSScriptRoot 'fixtures.cjs') $taskFixtures
if($LASTEXITCODE -ne 0){throw 'Node fixture generation failed'}
$taskSources=@((Join-Path $taskProject 'android/src/local/r6calls/maps/CatalogCore.java'),(Join-Path $taskProject 'android/src/local/r6calls/maps/UpdateCore.java'),(Join-Path $PSScriptRoot 'CatalogBaselineRegression.java'))
& (Join-Path $JdkPath 'bin/javac.exe') '-J-Duser.language=en' '-J-Dfile.encoding=UTF-8' '-Xlint:-options' -encoding UTF-8 --release 8 -cp $taskJar -d $taskRun @taskSources
if($LASTEXITCODE -ne 0){throw 'Baseline regression compilation failed'}
& (Join-Path $JdkPath 'bin/java.exe') -cp ($taskRun+';'+$taskJar) local.r6calls.maps.CatalogBaselineRegression (Join-Path $taskProject 'web/catalog-baseline.json') $taskFixtures $OutputPath $Flavor
if($LASTEXITCODE -ne 0){throw 'Baseline regression failed'}
