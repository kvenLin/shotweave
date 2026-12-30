# Run from the repository or the portable Windows bundle. Only migrate the
# exact uncustomized MCP entry created by older versions of Connect-Codex.
param([switch]$Local, [switch]$AuthorizeCreation)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
Set-Location -LiteralPath $root
$node = (Get-Command node.exe -ErrorAction Stop).Source
$cli = (Get-Command codex -ErrorAction Stop).Source
& $node -e 'const [major,minor]=process.versions.node.split(String.fromCharCode(46)).map(Number);process.exit(Number(major<22||(major===22&&minor<19)))'
if ($LASTEXITCODE) { throw 'Node 22.19 or newer must be on PATH.' }

function Invoke-ShotWeaveCodex {
    $lines = & $cli @args
    if ($LASTEXITCODE) { throw "Codex command failed ($LASTEXITCODE)." }
    return $lines
}
function Get-ShotWeaveMcp {
    $registered = Invoke-ShotWeaveCodex mcp list --json | ConvertFrom-Json
    return $registered | Where-Object { $_.name -eq 'shotweave' }
}
function Get-ShotWeaveMarketplace {
    $markets = Invoke-ShotWeaveCodex plugin marketplace list --json | ConvertFrom-Json
    return $markets.marketplaces | Where-Object { $_.name -eq 'shotweave' }
}
function Get-ShotWeaveSkillNames([string]$PluginRoot) {
    $manifest = Get-Content -LiteralPath (Join-Path $PluginRoot '.codex-plugin\plugin.json') -Encoding UTF8 -Raw | ConvertFrom-Json
    if (!$manifest.skills) { throw 'Missing skills path in plugin manifest.' }
    $folder = Join-Path $PluginRoot $manifest.skills
    $dirs = @(Get-ChildItem -LiteralPath $folder -Directory)
    if (!$dirs.Count) { throw "No skills found in $folder." }
    foreach ($dir in $dirs) {
        $file = Join-Path $dir.FullName 'SKILL.md'
        if (!(Test-Path -LiteralPath $file -PathType Leaf) -or !(Get-Item -LiteralPath $file).Length) {
            throw "Missing or empty $($dir.Name)/SKILL.md in $folder."
        }
        $dir.Name
    }
}
$entry = Get-ShotWeaveMcp
$legacy = Join-Path $root 'dist\main.cjs'
$old = $false
if ($entry) {
    $t = $entry.transport
    $old = $t.type -eq 'stdio' -and $t.args.Count -eq 2 -and $t.args[0] -eq $legacy -and $t.args[1] -eq 'mcp' -and
        [IO.Path]::GetFileName($t.command) -in @('node','node.exe') -and !$t.cwd -and !$t.env -and !$t.env_vars
    $plugin = $t.args[0] -eq './mcp.cjs' -and $t.cwd -match '[\\/]shotweave[\\/]shotweave[\\/]'
    if ((!$old -and !$plugin) -or !$entry.enabled -or $entry.enabled_tools -or $entry.disabled_tools -or
        $entry.startup_timeout_sec -or $entry.tool_timeout_sec) {
        throw 'Existing shotweave MCP is customized or belongs to a different installation. Left unchanged.'
    }
}

$market = Get-ShotWeaveMarketplace
if ($Local) {
    if ($market -and $market.root -ne $root) { throw 'Another ShotWeave marketplace is already configured.' }
    if (!$market) { Invoke-ShotWeaveCodex plugin marketplace add $root }
} elseif ($market) {
    Invoke-ShotWeaveCodex plugin marketplace upgrade shotweave
} else {
    Invoke-ShotWeaveCodex plugin marketplace add kvenLin/shotweave
}
$install = Invoke-ShotWeaveCodex plugin add shotweave@shotweave --json | ConvertFrom-Json
$installed = $install.installedPath
foreach ($part in @('mcp.cjs','app\main.cjs','.mcp.json')) {
    if (!(Test-Path -LiteralPath (Join-Path $installed $part) -PathType Leaf)) { throw "Missing plugin file $part." }
}
# The portable bundle may be older than the marketplace snapshot just installed.
$market = Get-ShotWeaveMarketplace
if (!$market.root) { throw 'Cannot locate the updated ShotWeave marketplace.' }
$expected = @(Get-ShotWeaveSkillNames (Join-Path $market.root 'plugins\shotweave'))
$skills = @(Get-ShotWeaveSkillNames $installed)
foreach ($difference in (Compare-Object $expected $skills -CaseSensitive)) {
    if ($difference.SideIndicator -eq '<=') { throw "Missing installed skill: $($difference.InputObject)." }
    throw "Unexpected installed skill: $($difference.InputObject)."
}
$workspace = Join-Path $root '.data'
if (Test-Path -LiteralPath (Join-Path $workspace 'config.json')) {
    & $node (Join-Path $installed 'mcp.cjs') link $workspace
    if ($LASTEXITCODE) { throw 'Could not connect existing workspace. Previous MCP registration preserved.' }
}
if ($old) {
    $previous = $entry.transport
    Invoke-ShotWeaveCodex mcp remove shotweave
}
try {
    $live = Get-ShotWeaveMcp
    if (!$live.enabled -or $live.transport.args[0] -ne './mcp.cjs' -or
        (Resolve-Path -LiteralPath $live.transport.cwd).Path -ne (Resolve-Path -LiteralPath $installed).Path) {
        throw 'The plugin MCP did not load.'
    }
} catch {
    if ($old) { Invoke-ShotWeaveCodex mcp add shotweave -- $previous.command $legacy mcp }
    throw
}
& $node (Join-Path $installed 'mcp.cjs') check-upgrade
if ($LASTEXITCODE) { throw 'Plugin installed. The running workbench could not be updated. Check the local server log.' }
if ($AuthorizeCreation) {
    & $node (Join-Path $installed 'approvals.mjs') --enable
    if ($LASTEXITCODE) { throw 'Plugin installed. Could not verify creation permissions.' }
}
Write-Output "ShotWeave $($install.version) installed. MCP enabled. Skills verified: $($skills.Count). Open a new Codex chat."
