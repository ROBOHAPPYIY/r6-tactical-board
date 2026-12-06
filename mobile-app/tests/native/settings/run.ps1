[CmdletBinding()]
param([string]$JdkPath = '', [string]$OutputPath = '')
$ErrorActionPreference = 'Stop'
if (-not $JdkPath -and $env:R6_TEST_JDK_BIN) { $JdkPath = Split-Path -Parent $env:R6_TEST_JDK_BIN }
if (-not $JdkPath) { $JdkPath = $env:JAVA_HOME }
if (-not $JdkPath) { throw 'Pass -JdkPath or R6_TEST_JDK_BIN / JAVA_HOME.' }
$appRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
if (-not (Test-Path -LiteralPath (Join-Path $appRoot 'android\src\local\r6calls\maps\AppSettingsBridge.java'))) {
    $appRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\mobile-app'))
}
if (-not $OutputPath) { $OutputPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'mobile-global-settings-native-regression.json' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
New-Item -ItemType Directory -Path (Split-Path -Parent $OutputPath) -Force | Out-Null
$tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$classes = Join-Path $tempBase ('r6calls-settings-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $classes -Force | Out-Null
try {
    $sources = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Recurse -File -Filter '*.java' | ForEach-Object FullName)
    $sources += Join-Path $appRoot 'android\src\local\r6calls\maps\AppSettingsBridge.java'
    $sources += Join-Path $appRoot 'android\src\local\r6calls\maps\OrientationPreference.java'
    & (Join-Path $JdkPath 'bin\javac.exe') '-J-Duser.language=en' '-Xlint:-options' -encoding UTF-8 --release 8 -d $classes @sources
    if ($LASTEXITCODE -ne 0) { throw 'Settings bridge javac failed.' }
    & (Join-Path $JdkPath 'bin\java.exe') -cp $classes local.r6calls.maps.AppSettingsRegression $OutputPath $appRoot
    if ($LASTEXITCODE -ne 0) { throw 'Settings bridge regression failed.' }
} finally {
    $target = [IO.Path]::GetFullPath($classes)
    if ($target.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $target) -like 'r6calls-settings-*') { Remove-Item -LiteralPath $target -Recurse -Force }
}
