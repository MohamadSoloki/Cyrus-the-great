param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$originalSdk = $env:CYRUS_WEBVIEW2_SDK
Push-Location -LiteralPath $project
try {
    $hostTarget = rustc -vV | Where-Object { $_ -eq 'host: x86_64-pc-windows-msvc' }
    if (-not $hostTarget) { throw 'Use the x64 Windows MSVC Rust toolchain to package Cyrus.' }
    if (!$env:CYRUS_WEBVIEW2_SDK) {
        $env:CYRUS_WEBVIEW2_SDK = & "$PSScriptRoot/get-webview2-sdk.ps1" -Destination (Join-Path $project 'target/webview2')
    }
    if (-not $SkipBuild) {
        cargo build --release --locked
        if ($LASTEXITCODE -ne 0) { throw 'The Windows build failed.' }
    }
    $line = Select-String -LiteralPath 'Cargo.toml' -Pattern '^version = "([0-9]+.[0-9]+.[0-9]+)"$'
    if (-not $line) { throw 'Set a stable major.minor.patch version in Cargo.toml.' }
    $version = $line.Matches[0].Groups[1].Value
    $target = Get-Item -LiteralPath 'target/release/cyrus.exe'
    $output = Join-Path $project 'dist'
    $folder = "cyrus-$version-windows-x64"
    $stage = Join-Path $output ('.stage-' + [Guid]::NewGuid().ToString('N'))
    $portable = Join-Path $stage $folder
    New-Item -ItemType Directory -Path $portable -Force | Out-Null
    try {
        Copy-Item -LiteralPath $target.FullName -Destination (Join-Path $portable 'cyrus.exe')
        Copy-Item -LiteralPath 'README.md' -Destination (Join-Path $portable 'Read me.md')
        $binaryHash = (Get-FileHash -LiteralPath $target.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        Set-Content -LiteralPath (Join-Path $portable 'SHA256.txt') -Value "$binaryHash  cyrus.exe"
        $metadata = cargo metadata --format-version 1 --locked --filter-platform x86_64-pc-windows-msvc
        if ($LASTEXITCODE -ne 0) { throw 'Could not inventory Rust dependencies.' }
        $packages = ($metadata | ConvertFrom-Json).packages | Where-Object { $_.source }
        $notices = [Collections.Generic.List[string]]::new()
        $notices.Add("Cyrus $version third-party notices")
        foreach ($package in ($packages | Sort-Object name,version)) {
            $notices.Add("")
            $notices.Add(('=' * 68))
            $notices.Add(("{0} {1} | {2}" -f $package.name,$package.version,$package.license))
            $directory = Split-Path -Parent $package.manifest_path
            foreach ($file in (Get-ChildItem -LiteralPath $directory -File | Where-Object Name -Match '^(LICEN[CS]E|COPYING|NOTICE|UNLICENSE|COPYRIGHT)')) {
                $notices.Add("")
                $notices.Add($file.Name)
                $notices.Add([IO.File]::ReadAllText($file.FullName))
            }
        }
        $notices.Add('')
        $notices.Add('SQLite is distributed in the public domain. See https://sqlite.org/copyright.html.')
        foreach ($file in 'LICENSE.txt', 'NOTICE.txt') {
            $notices.Add('')
            $notices.Add("Microsoft Edge WebView2 SDK · $file")
            $notices.Add([IO.File]::ReadAllText((Join-Path $env:CYRUS_WEBVIEW2_SDK $file)))
        }
        $rustRoot = rustc --print sysroot
        foreach ($file in (Get-ChildItem -LiteralPath $rustRoot -File | Where-Object Name -Match '^LICEN[CS]E')) {
            $notices.Add('')
            $notices.Add("Rust toolchain $($file.Name)")
            $notices.Add([IO.File]::ReadAllText($file.FullName))
        }
        Set-Content -LiteralPath (Join-Path $portable 'Third-party notices.txt') -Value $notices -Encoding utf8
        $archive = Join-Path $output "Cyrus-$version-windows-x64.zip"
        Compress-Archive -LiteralPath $portable -DestinationPath $archive -CompressionLevel Optimal -Force
        $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
        $iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
        if (-not $iscc) { throw 'Install Inno Setup 6 (winget install JRSoftware.InnoSetup) to build the installer.' }
        & $iscc "/DAppVersion=$version" "/DSourceExe=$($target.FullName)" 'installer\cyrus.iss'
        if ($LASTEXITCODE -ne 0) { throw 'The installer build failed.' }
        Write-Output (Join-Path $output "Cyrus-$version-Setup.exe")
        Write-Output "$archive"
        Write-Output "ZIP SHA-256 $hash"
    } finally {
        Get-ChildItem -LiteralPath $portable -File | Remove-Item
        Remove-Item -LiteralPath $portable
        Remove-Item -LiteralPath $stage
    }
} finally {
    $env:CYRUS_WEBVIEW2_SDK = $originalSdk
    Pop-Location
}
