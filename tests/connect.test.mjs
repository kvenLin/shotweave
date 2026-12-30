import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

// Run the actual portable installer. Only the Codex CLI and installed MCP are fixtures.
test(
  'Connect-Codex verifies the current marketplace skills before reporting success',
  {
    skip: process.platform !== 'win32',
  },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave connect-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
    const market = path.join(root, 'market', 'plugins', 'shotweave')
    const installed = path.join(root, 'installed')
    const write = (file, content = '') => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, content)
    }
    const script = path.join(root, 'tools', 'connect.ps1')
    write(script, fs.readFileSync('tools/connect.ps1'))
    write(path.join(root, 'skills', 'old-portable-skill', 'SKILL.md'), 'Old copy')
    write(
      path.join(root, 'codex.ps1'),
      `
$installed = Join-Path $PSScriptRoot 'installed'
switch ($args -join ' ') {
  'mcp list --json' {
    if (Test-Path -LiteralPath "$PSScriptRoot/added") {
      ConvertTo-Json -InputObject @(@{name='shotweave';enabled=$true;transport=@{args=@('./mcp.cjs');cwd=$installed}}) -Depth 5
    } else { '[]' }
  }
  'plugin marketplace list --json' {
    @{marketplaces=@(@{name='shotweave';root=(Join-Path $PSScriptRoot 'market')})} | ConvertTo-Json -Depth 4
  }
  'plugin marketplace upgrade shotweave' {}
  'plugin add shotweave@shotweave --json' {
    New-Item -ItemType File -Path "$PSScriptRoot/added" | Out-Null
    @{installedPath=$installed;version='9.8.7'} | ConvertTo-Json
  }
  default { throw "Unexpected Codex command: $args" }
}
exit 0
`,
    )
    write(path.join(installed, 'mcp.cjs'), "console.log('MCP invoked')")
    write(path.join(installed, 'app', 'main.cjs'))
    write(path.join(installed, '.mcp.json'), '{}')
    for (const dir of [market, installed]) {
      write(path.join(dir, '.codex-plugin', 'plugin.json'), JSON.stringify({ skills: './skills/' }))
      fs.mkdirSync(path.join(dir, 'skills'))
    }
    const skill = (dir, name) => path.join(dir, 'skills', name, 'SKILL.md')
    const add = (name) => {
      for (const dir of [market, installed]) write(skill(dir, name), '# ' + name)
    }
    const run = () => {
      fs.rmSync(path.join(root, 'added'), { force: true })
      const env = { ...process.env, CODEX_HOME: path.join(root, 'codex'), USERPROFILE: root, HOME: root }
      const key = Object.keys(env).find((k) => k.toLowerCase() === 'path')
      env[key] = [root, path.dirname(process.execPath), path.join(env.SystemRoot, 'System32')].join(';')
      const powershell = path.join(
        process.env.SystemRoot,
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      )
      const result = spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
        cwd: root,
        env,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20000,
      })
      assert.ifError(result.error)
      return result
    }
    const rejected = (pattern) => {
      const { status, stdout, stderr } = run()
      assert.notEqual(status, 0)
      assert.match(stderr, pattern)
      assert.doesNotMatch(stdout, /MCP invoked|Open a new Codex chat/)
    }
    await t.test('an empty marketplace cannot pass', () => rejected(/no skills/i))
    const names = fs
      .readdirSync('skills', { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
    for (const name of names) add(name)
    for (const count of [names.length, names.length + 1]) {
      if (count > names.length) add('future-skill')
      await t.test('reports ' + count + ' installed skills', () => {
        const { status, stdout, stderr } = run()
        assert.equal(status, 0, stderr)
        assert.match(stdout, /MCP invoked/)
        assert(
          stdout.includes('ShotWeave 9.8.7 installed. MCP enabled. Skills verified: ' + count + '.'),
          stdout,
        )
      })
    }
    await t.test('a missing SKILL.md stops installation before MCP startup', () => {
      fs.unlinkSync(skill(installed, 'future-skill'))
      rejected(/future-skill[\\/]SKILL\.md/i)
    })
    await t.test('an entirely missing skill directory also fails', () => {
      fs.rmdirSync(path.dirname(skill(installed, 'future-skill')))
      rejected(/future-skill/i)
    })
    await t.test('an unrelated skill cannot replace a missing one with the same total count', () => {
      write(skill(installed, 'stale-skill'), '# Stale')
      rejected(/stale-skill|future-skill/i)
    })
    await t.test('an empty skill file is not counted', () => {
      write(skill(installed, 'future-skill'))
      rejected(/future-skill[\\/]SKILL\.md/i)
    })
  },
)
