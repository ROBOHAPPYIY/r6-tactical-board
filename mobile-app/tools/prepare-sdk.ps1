[CmdletBinding()]
param([string]$Proxy = '')
$ErrorActionPreference = 'Stop'
$toolsDir = [IO.Path]::GetFullPath($PSScriptRoot)
$manifest = Get-Content -LiteralPath (Join-Path $toolsDir 'sdk-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$downloads = Join-Path $toolsDir 'downloads'
New-Item -ItemType Directory -Path $downloads -Force | Out-Null
if (-not $Proxy) {
    $systemProxy = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue).ProxyServer
    if ($systemProxy -and $systemProxy -notmatch ';|=') { $Proxy = 'http://' + ($systemProxy -replace '^https?://', '') }
}
foreach ($part in @($manifest.platform, $manifest.buildTools)) {
    $filename = [IO.Path]::GetFileName(([uri]$part.url).AbsolutePath)
    $archive = Join-Path $downloads $filename
    if (-not (Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA1).Hash.ToLowerInvariant() -ne $part.sha1) {
        Write-Host ('Downloading official Android package: ' + $part.package)
        $curlArguments = @('--fail', '--location', '--silent', '--show-error', '--retry', '2', '--connect-timeout', '20', '--max-time', '600', '--output', $archive)
        if ($Proxy) { $curlArguments += @('--proxy', $Proxy) }
        $curlArguments += [string]$part.url
        & curl.exe @curlArguments
        if ($LASTEXITCODE -ne 0) { throw ('Android package download failed: ' + $part.package) }
    }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA1).Hash.ToLowerInvariant() -ne $part.sha1) { throw ('Android package checksum mismatch: ' + $filename) }
    if ((Get-Item -LiteralPath $archive).Length -ne [long]$part.bytes) { throw ('Android package size mismatch: ' + $filename) }
    $destination = Split-Path -Parent (Join-Path $toolsDir $part.local)
    Expand-Archive -LiteralPath $archive -DestinationPath $destination -Force
}
Write-Host 'Official Android platform 35 and Build Tools 35.0.0 are ready.'
