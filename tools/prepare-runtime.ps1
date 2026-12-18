$ErrorActionPreference = 'Stop'
$dest = Join-Path (Split-Path $PSScriptRoot -Parent) 'runtime'
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$zip = Join-Path $dest 'node.zip'
$url = 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip'
$sha = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$ProgressPreference = 'SilentlyContinue'
Write-Output 'Preparing a local Node.js runtime in the project directory...'
Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha) {
    throw 'Node.js package failed SHA-256 verification. Check the connection and retry.'
}
tar.exe -xf $zip -C $dest --strip-components 1
if ($LASTEXITCODE -ne 0) { throw 'Node.js extraction failed.' }
& (Join-Path $dest 'node.exe') --version
if ($LASTEXITCODE -ne 0) { throw 'Node.js could not start.' }
