[CmdletBinding()]
param(
    [string]$JdkPath = '',
    [string]$OutputPath = ''
)
$ErrorActionPreference = 'Stop'
$projectDir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
if (-not $JdkPath -and $env:R6_TEST_JDK_BIN) { $JdkPath = Split-Path -Parent $env:R6_TEST_JDK_BIN }
if (-not $JdkPath) { $JdkPath = $env:JAVA_HOME }
if (-not $JdkPath) { throw 'Pass -JdkPath or R6_TEST_JDK_BIN / JAVA_HOME.' }
if (-not $OutputPath) { $OutputPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'mobile-v18-orientation-native-regression.json' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
New-Item -ItemType Directory -Path (Split-Path -Parent $OutputPath) -Force | Out-Null
$javac = Join-Path $JdkPath 'bin\javac.exe'
$java = Join-Path $JdkPath 'bin\java.exe'
$production = Join-Path $projectDir 'android\src\local\r6calls\maps\OrientationPolicy.java'
if (-not (Test-Path -LiteralPath $production)) {
    # The unified runner copies native suites into its isolated historical layout.
    $production = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\mobile-app\android\src\local\r6calls\maps\OrientationPolicy.java'))
}
$appRoot = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $production) '..\..\..\..\..'))
$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$classes = Join-Path $temporaryRoot ('r6calls-orientation-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $classes -Force | Out-Null
try {
    & $javac '-J-Duser.language=en' '-Xlint:-options' -encoding UTF-8 --release 8 -d $classes $production (Join-Path $PSScriptRoot 'src\local\r6calls\maps\OrientationPolicyRegression.java')
    if ($LASTEXITCODE -ne 0) { throw 'Orientation policy javac failed.' }
    & $java -cp $classes local.r6calls.maps.OrientationPolicyRegression $OutputPath $appRoot
    if ($LASTEXITCODE -ne 0) { throw 'Orientation policy regression failed.' }
} finally {
    $resolvedClasses = [IO.Path]::GetFullPath($classes)
    if ($resolvedClasses.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedClasses) -like 'r6calls-orientation-*') {
        Remove-Item -LiteralPath $resolvedClasses -Recurse -Force
    }
}
