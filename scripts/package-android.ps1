param(
    [Parameter(Mandatory)] [string] $Keystore,
    [string] $KeyAlias = 'cyrus',
    [string] $Sdk = $env:ANDROID_HOME,
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $BuildTools,
    [string] $PlatformJar,
    [string] $OutputDir
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$source = Join-Path $repo 'android/app/src/main'
$versionLine = Select-String -Path (Join-Path $repo 'Cargo.toml') -Pattern '^version\s*=\s*"([0-9]+)\.([0-9]+)\.([0-9]+)"\s*$' |
    Select-Object -First 1
if (!$versionLine) { throw 'Expected a stable version in Cargo.toml.' }
$parts = $versionLine.Matches[0].Groups
$major = [int] $parts[1].Value
$minor = [int] $parts[2].Value
$patch = [int] $parts[3].Value
$version = "$major.$minor.$patch"
$versionCode = (1000000 * $major) + (1000 * $minor) + $patch
if ($minor -gt 999 -or $patch -gt 999 -or $versionCode -lt 1 -or $versionCode -gt 2100000000) {
    throw 'Cargo version is outside the supported Android version code range.'
}

if (!$JavaHome) { throw 'Set JAVA_HOME to a JDK (17 or later).' }
if (!$Sdk -and (!$BuildTools -or !$PlatformJar)) {
    throw 'Set ANDROID_HOME to an Android SDK with platform 35 and build-tools 35.0.1.'
}
if (!$BuildTools) { $BuildTools = Join-Path $Sdk 'build-tools/35.0.1' }
if (!$PlatformJar) { $PlatformJar = Join-Path $Sdk 'platforms/android-35/android.jar' }
if (!$OutputDir) { $OutputDir = Join-Path $repo 'dist' }
if (!$env:CYRUS_ANDROID_KEYSTORE_PASSWORD) { throw 'Set CYRUS_ANDROID_KEYSTORE_PASSWORD.' }
$keyPasswordEnv = 'CYRUS_ANDROID_KEYSTORE_PASSWORD'
if ($env:CYRUS_ANDROID_KEY_PASSWORD) { $keyPasswordEnv = 'CYRUS_ANDROID_KEY_PASSWORD' }

$suffix = if ([System.IO.Path]::DirectorySeparatorChar -eq '\') { '.exe' } else { '' }
$java = Join-Path $JavaHome "bin/java$suffix"
$javac = Join-Path $JavaHome "bin/javac$suffix"
$jar = Join-Path $JavaHome "bin/jar$suffix"
$aapt2 = Join-Path $BuildTools "aapt2$suffix"
$d8 = Join-Path $BuildTools 'lib/d8.jar'
$zipalign = Join-Path $BuildTools "zipalign$suffix"
$apksigner = Join-Path $BuildTools 'lib/apksigner.jar'
$keystorePath = (Resolve-Path -LiteralPath $Keystore).Path
foreach ($required in @($java, $javac, $jar, $aapt2, $d8, $zipalign, $apksigner, $PlatformJar)) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Required build tool or SDK file missing. $required" }
}

function Invoke-Tool {
    param([string] $Tool, [string[]] $ToolArguments)
    & $Tool @ToolArguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Tool) failed with exit code $LASTEXITCODE." }
}

$build = Join-Path $repo ('target/android/' + [Guid]::NewGuid().ToString('N'))
$generated = Join-Path $build 'generated'
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
New-Item -ItemType Directory -Force $generated, $classes, $dex, $OutputDir | Out-Null
$resources = Join-Path $build 'resources.zip'
$unsigned = Join-Path $build 'unsigned.apk'
$aligned = Join-Path $build 'aligned.apk'
$classArchive = Join-Path $build 'classes.jar'
$signed = Join-Path $build 'signed.apk'
$manifest = Join-Path $source 'AndroidManifest.xml'

Invoke-Tool $aapt2 @('compile', '--dir', (Join-Path $source 'res'), '-o', $resources)
Invoke-Tool $aapt2 @('link', '-I', $PlatformJar, '--manifest', $manifest, '--java', $generated,
    '--min-sdk-version', '26', '--target-sdk-version', '35', '--version-code', "$versionCode",
    '--version-name', $version, '-o', $unsigned, $resources)
$javaSources = @(Get-ChildItem (Join-Path $source 'java'), $generated -Recurse -File -Filter '*.java' |
    Select-Object -ExpandProperty FullName)
Invoke-Tool $javac (@('-encoding', 'UTF-8', '--release', '8', '-Xlint:-options', '-classpath', $PlatformJar,
    '-d', $classes) + $javaSources)
Invoke-Tool $jar @('cf', $classArchive, '-C', $classes, '.')
Invoke-Tool $java @('-cp', $d8, 'com.android.tools.r8.D8', '--release', '--lib', $PlatformJar,
    '--min-api', '26', '--output', $dex, $classArchive)

Add-Type -AssemblyName System.IO.Compression.FileSystem
$apk = [System.IO.Compression.ZipFile]::Open($unsigned, [System.IO.Compression.ZipArchiveMode]::Update)
try {
    foreach ($entry in Get-ChildItem $dex -File -Filter 'classes*.dex') {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apk, $entry.FullName, $entry.Name) | Out-Null
    }
} finally {
    $apk.Dispose()
}
Invoke-Tool $zipalign @('-f', '4', $unsigned, $aligned)
Invoke-Tool $java @('-jar', $apksigner, 'sign', '--ks', $keystorePath, '--ks-key-alias', $KeyAlias,
    '--ks-pass', 'env:CYRUS_ANDROID_KEYSTORE_PASSWORD', '--key-pass', "env:$keyPasswordEnv", '--out', $signed, $aligned)
Invoke-Tool $java @('-jar', $apksigner, 'verify', '--verbose', $signed)
Invoke-Tool $zipalign @('-c', '4', $signed)
$output = Join-Path $OutputDir "Cyrus-$version-android.apk"
Copy-Item -LiteralPath $signed -Destination $output
Get-Item -LiteralPath $output
