param([Parameter(Mandatory)][string]$Destination)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$version = '1.0.4022.49'
$checksum = 'EE9DE67E5BB9EF3A96C5689B2EFC8188E2DF160A0E79234C0404243782FDE5FB'
$directory = Join-Path $Destination $version
if (Test-Path -LiteralPath (Join-Path $directory 'build/native/include/WebView2.h')) {
    Write-Output $directory
    return
}

$stage = Join-Path $Destination ([Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$archive = Join-Path $stage 'webview2.zip'
$uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
try {
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $archive -TimeoutSec 120
    $stream = [IO.File]::OpenRead($archive)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '')
    } finally {
        $sha256.Dispose()
        $stream.Dispose()
    }
    if ($actual -ne $checksum) {
        throw 'The Microsoft WebView2 SDK checksum did not match.'
    }
    $unzipped = Join-Path $stage 'sdk'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $unzipped)
    Move-Item -LiteralPath $unzipped -Destination $directory
    Write-Output $directory
} finally {
    $stageRoot = (Resolve-Path -LiteralPath $stage).Path
    $parent = (Resolve-Path -LiteralPath $Destination).Path.TrimEnd('\') + '\'
    if ($stageRoot.StartsWith($parent, [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force
    }
}
