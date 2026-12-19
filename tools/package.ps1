param([string]$MediaDir)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)
if (-not (Test-Path 'dist/main.cjs')) { throw 'Run npm run build first.' }
$bundle = Join-Path $PWD ('artifacts/ShotWeave-' + (Get-Date -Format yyyyMMddHHmmss))
$bin = Join-Path $bundle 'bin'
New-Item -ItemType Directory -Path $bin -Force | Out-Null
$node = (Get-Command node.exe).Source
if (Test-Path 'runtime/node.exe') { $node = (Resolve-Path 'runtime/node.exe').Path }
Copy-Item -LiteralPath $node -Destination $bin
Copy-Item -LiteralPath (Join-Path (Split-Path $node -Parent) 'LICENSE') -Destination (Join-Path $bin 'NODE-LICENSE.txt')
if ($MediaDir) {
    foreach ($part in @('bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE', 'README.txt')) {
        Copy-Item -LiteralPath (Join-Path $MediaDir $part) -Destination $bin
    }
}
foreach ($file in @('Start.cmd','Connect-Codex.cmd','README.md','AGENTS.md','skills','docs','dist')) {
    Copy-Item -LiteralPath $file -Destination $bundle -Recurse
}
New-Item -ItemType Directory -Path (Join-Path $bundle 'tools') -Force | Out-Null
Copy-Item -LiteralPath 'tools/connect.ps1' -Destination (Join-Path $bundle 'tools')
$zip = Join-Path $PWD 'artifacts/ShotWeave-Windows-x64.zip'
Compress-Archive -Path $bundle -DestinationPath $zip -CompressionLevel Optimal -Force
Write-Output $bundle
# npm may run Windows PowerShell with a PowerShell 7 module path. Use .NET
# directly so packaging does not depend on the Get-FileHash cmdlet.
$stream = [IO.File]::OpenRead($zip)
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
} finally {
    $sha.Dispose()
    $stream.Dispose()
}
$checksum = $digest + '  ' + [IO.Path]::GetFileName($zip)
[IO.File]::WriteAllText($zip + '.sha256', $checksum + [Environment]::NewLine, [Text.Encoding]::ASCII)
Write-Output $checksum
