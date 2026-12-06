[CmdletBinding()]
param(
    [string]$JdkPath = '',
    [string]$WebPath = '',
    [switch]$CompileOnly,
    [string]$SdkDir = '',
    [string]$SigningDir = ''
)
$ErrorActionPreference = 'Stop'
$projectDir = [IO.Path]::GetFullPath($PSScriptRoot)
if (-not $WebPath) { $WebPath = Join-Path $projectDir 'web' }
$androidDir = Join-Path $projectDir 'android'
$manifestPath = Join-Path $androidDir 'AndroidManifest.xml'
[xml]$manifestDocument = Get-Content -LiteralPath $manifestPath -Raw
$androidNamespace = 'http://schemas.android.com/apk/res/android'
$packageName = $manifestDocument.manifest.GetAttribute('package')
$versionCode = $manifestDocument.manifest.GetAttribute('versionCode', $androidNamespace)
$versionName = $manifestDocument.manifest.GetAttribute('versionName', $androidNamespace)
$minSdk = $manifestDocument.manifest.'uses-sdk'.GetAttribute('minSdkVersion', $androidNamespace)
$targetSdk = $manifestDocument.manifest.'uses-sdk'.GetAttribute('targetSdkVersion', $androidNamespace)
if ($versionCode -notmatch '^[1-9][0-9]*$' -or $versionName -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*$') { throw 'Manifest version code/name is invalid.' }
if ($minSdk -notmatch '^[0-9]+$' -or $targetSdk -notmatch '^[0-9]+$') { throw 'Manifest SDK values must be numeric.' }
if (-not $SdkDir) { $SdkDir = Join-Path $projectDir 'tools\sdk' }
$buildTools = Join-Path $sdkDir 'build-tools\android-15'
$platformDir = Join-Path $sdkDir 'platforms\android-35'
if (-not $JdkPath) {
    $jdkCandidates = @(
        $env:JAVA_HOME,
        'C:\Program Files\JetBrains\IntelliJ IDEA 2026.1.1\jbr',
        'C:\Program Files\JetBrains\PyCharm 2026.1\jbr'
    )
    $JdkPath = $jdkCandidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'bin\javac.exe')) } | Select-Object -First 1
}
if (-not $JdkPath) { throw 'JDK not found. Pass -JdkPath pointing to a JDK with java, javac, jar and keytool.' }
$java = Join-Path $JdkPath 'bin\java.exe'
$javac = Join-Path $JdkPath 'bin\javac.exe'
$keytool = Join-Path $JdkPath 'bin\keytool.exe'
$androidJar = Join-Path $platformDir 'android.jar'
$aapt = Join-Path $buildTools 'aapt2.exe'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$d8Jar = Join-Path $buildTools 'lib\d8.jar'
$signerJar = Join-Path $buildTools 'lib\apksigner.jar'
foreach ($required in @($java, $javac, $keytool, $androidJar, $aapt, $zipalign, $d8Jar, $signerJar)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "Build dependency missing: $required. See android\BUILDING.md." }
}
if (-not $CompileOnly -and -not (Test-Path -LiteralPath (Join-Path $WebPath 'index.html'))) { throw 'Web assets are not ready: web/index.html is missing.' }
function Invoke-BuildTool([string]$Executable, [string[]]$Arguments) {
    # The Windows AAPT2/zipalign binaries accept relative paths in a Chinese
    # working directory but cannot open the same resource by its absolute name.
    $prefix = $projectDir.TrimEnd('\') + '\'
    $relativeArguments = foreach ($argument in $Arguments) {
        if ($argument.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { $argument.Substring($prefix.Length) }
        else { $argument }
    }
    Push-Location -LiteralPath $projectDir
    try {
        & $Executable @relativeArguments
        if ($LASTEXITCODE -ne 0) { throw ('Build tool failed: ' + [IO.Path]::GetFileName($Executable) + ', exit ' + $LASTEXITCODE) }
    } finally { Pop-Location }
}
$buildBase = Join-Path $androidDir 'build'
$runDir = Join-Path $buildBase ('run-' + [DateTime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
$generated = Join-Path $runDir 'generated'
$classes = Join-Path $runDir 'classes'
$dex = Join-Path $runDir 'dex'
New-Item -ItemType Directory -Path $runDir, $generated, $classes, $dex -Force | Out-Null
$resources = Join-Path $runDir 'compiled-resources.zip'
$resourceApk = Join-Path $runDir 'resources.apk'
Write-Host 'Compiling Android resources...'
Invoke-BuildTool $aapt @('compile', '--dir', (Join-Path $androidDir 'res'), '-o', $resources)
$linkArguments = @('link', '-o', $resourceApk, '--manifest', $manifestPath, '-I', $androidJar, '--java', $generated, '--min-sdk-version', $minSdk, '--target-sdk-version', $targetSdk, '--version-code', $versionCode, '--version-name', $versionName, $resources)
Invoke-BuildTool $aapt $linkArguments
Write-Host 'Compiling the offline Android host...'
$sourceFiles = @(Get-ChildItem -LiteralPath (Join-Path $androidDir 'src'), $generated -Filter '*.java' -Recurse | ForEach-Object FullName)
Invoke-BuildTool $javac (@('-J-Duser.language=en', '-J-Dfile.encoding=UTF-8', '-Xlint:-options', '-encoding', 'UTF-8', '--release', '8', '-classpath', $androidJar, '-d', $classes) + $sourceFiles)
$dexInputs = @(Get-ChildItem -LiteralPath $classes -Filter '*.class' -Recurse | ForEach-Object FullName)
Invoke-BuildTool $java (@('-cp', $d8Jar, 'com.android.tools.r8.D8', '--min-api', $minSdk, '--lib', $androidJar, '--output', $dex) + $dexInputs)
if ($CompileOnly) {
    Write-Host ('Native resources and DEX compiled successfully: ' + $runDir)
    return
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($resourceApk, [IO.Compression.ZipArchiveMode]::Update)
try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $dex 'classes.dex'), 'classes.dex', [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    # AAPT2 on Windows can retain backslashes in nested asset ZIP names. Add the
    # files explicitly with Android's forward-slash asset names before signing.
    $webRoot = [IO.Path]::GetFullPath($WebPath).TrimEnd('\', '/')
    foreach ($asset in @(Get-ChildItem -LiteralPath $webRoot -File -Recurse)) {
        $relative = $asset.FullName.Substring($webRoot.Length).TrimStart('\', '/').Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $asset.FullName, ('assets/' + $relative), [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $archive.Dispose() }
$aligned = Join-Path $runDir 'aligned.apk'
Invoke-BuildTool $zipalign @('-f', '-p', '4', $resourceApk, $aligned)
if ($SigningDir) {
    foreach ($name in @('r6maps-release.p12', 'keystore-password.txt')) {
        if (-not (Test-Path -LiteralPath (Join-Path $SigningDir $name) -PathType Leaf)) { throw 'The supplied signing directory must contain the existing key and password file.' }
    }
} else {
    $SigningDir = Join-Path $androidDir 'signing'
    New-Item -ItemType Directory -Path $SigningDir -Force | Out-Null
}
$keystore = Join-Path $signingDir 'r6maps-release.p12'
$passwordFile = Join-Path $signingDir 'keystore-password.txt'
if (-not (Test-Path -LiteralPath $keystore)) {
    if (Test-Path -LiteralPath $passwordFile) { throw 'Signing password exists without its key. Restore the matching keystore before rebuilding.' }
    $randomBytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($randomBytes) } finally { $random.Dispose() }
    [IO.File]::WriteAllText($passwordFile, [Convert]::ToBase64String($randomBytes), [Text.UTF8Encoding]::new($false))
    Invoke-BuildTool $keytool @('-J-Duser.language=en', '-J-Dfile.encoding=UTF-8', '-genkeypair', '-noprompt', '-alias', 'r6maps', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=R6 Offline Maps Local Build,O=Personal Offline,C=CN', '-keystore', $keystore, '-storetype', 'PKCS12', '-storepass:file', $passwordFile, '-keypass:file', $passwordFile)
}
if (-not (Test-Path -LiteralPath $passwordFile)) { throw 'The signing key password file is missing. Restore the existing signing files.' }
$outputApk = Join-Path $buildBase ('R6-Maps-Mobile-v' + $versionCode + '.apk')
Write-Host 'Signing the installable APK...'
Invoke-BuildTool $java @('-jar', $signerJar, 'sign', '--ks', $keystore, '--ks-key-alias', 'r6maps', '--ks-pass', ('file:' + $passwordFile), '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--v4-signing-enabled', 'false', '--out', $outputApk, $aligned)
$signatureReport = & $java -jar $signerJar verify --verbose --print-certs $outputApk
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
$signatureReport | Set-Content -LiteralPath (Join-Path $buildBase 'signature-verification.txt') -Encoding UTF8
Invoke-BuildTool $zipalign @('-c', '-p', '4', $outputApk)
$badging = Invoke-BuildTool $aapt @('dump', 'badging', $outputApk)
$permissionLines = @($badging | Where-Object { $_ -match '^uses-permission:' })
$implicitRead = @($badging | Where-Object { $_ -match "^uses-implied-permission: name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='28' reason='requested WRITE_EXTERNAL_STORAGE'" }).Count -eq 1
$expectedPermissionCount = 2
if ($implicitRead) { $expectedPermissionCount++ }
if ($permissionLines.Count -ne $expectedPermissionCount -or @($permissionLines | Where-Object { $_ -match "name='android.permission.INTERNET'" }).Count -ne 1 -or @($permissionLines | Where-Object { $_ -match "name='android.permission.WRITE_EXTERNAL_STORAGE' maxSdkVersion='28'" }).Count -ne 1 -or ($implicitRead -and @($permissionLines | Where-Object { $_ -match "name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='28'" }).Count -ne 1)) { throw 'APK permissions must be INTERNET and API-28-limited legacy storage, including only platform-implied READ.' }
$badging | Set-Content -LiteralPath (Join-Path $buildBase 'package-badging.txt') -Encoding UTF8
$xmlTree = Invoke-BuildTool $aapt @('dump', 'xmltree', $outputApk, '--file', 'AndroidManifest.xml')
$xmlTree | Set-Content -LiteralPath (Join-Path $buildBase 'manifest-compiled.txt') -Encoding UTF8
if (@($xmlTree | Where-Object { $_ -match 'E: uses-permission ' }).Count -ne 2 -or ($xmlTree -match 'android.permission.READ_EXTERNAL_STORAGE')) { throw 'Manifest must declare only INTERNET and API-28-limited WRITE; READ may only be platform-implied.' }
$apkArchive = [IO.Compression.ZipFile]::OpenRead($outputApk)
try {
    $assetCount = @($apkArchive.Entries | Where-Object FullName -like 'assets/*').Count
    $hasDex = [bool]$apkArchive.GetEntry('classes.dex')
    $hasIndex = [bool]$apkArchive.GetEntry('assets/index.html')
} finally { $apkArchive.Dispose() }
if (-not $hasDex -or -not $hasIndex) { throw 'Installable APK is incomplete.' }
$result = [ordered]@{
    pass = $true
    package = $packageName
    versionName = $versionName
    versionCode = [int]$versionCode
    minSdk = [int]$minSdk
    targetSdk = [int]$targetSdk
    orientation = $manifestDocument.manifest.application.activity.GetAttribute('screenOrientation', $androidNamespace)
    networkPermission = $true
    legacyMediaWritePermissionMaxSdk = 28
    legacyMediaReadImpliedByPlatform = $implicitRead
    nativeLibraries = $false
    assets = $assetCount
    bytes = (Get-Item -LiteralPath $outputApk).Length
    sha256 = (Get-FileHash -LiteralPath $outputApk -Algorithm SHA256).Hash.ToLowerInvariant()
    apk = $outputApk
    signatureVerified = $true
    zipAlignmentVerified = $true
    browserRenderingVerified = $false
}
$result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $buildBase 'build-report.json') -Encoding UTF8
$result | ConvertTo-Json
