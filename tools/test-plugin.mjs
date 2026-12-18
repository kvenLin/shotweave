// End-to-end check with a real Codex CLI, an empty profile and no model calls.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const cli = process.env.SHOTWEAVE_CODEX || (process.platform === 'win32' ? 'codex.exe' : 'codex')
const profile = fs.mkdtempSync(path.resolve('.test-plugin-'))
const home = path.join(profile, 'studio')
const env = {
  ...process.env,
  CODEX_HOME: path.join(profile, 'codex'),
  USERPROFILE: profile,
  HOME: profile,
  SHOTWEAVE_HOME: home,
  SHOTWEAVE_PORT: String(28000 + Math.floor(Math.random() * 24000)),
}
fs.mkdirSync(env.CODEX_HOME)
const run = (...args) =>
  execFileSync(cli, args, { env, cwd: profile, encoding: 'utf8', windowsHide: true, timeout: 90000 })
const plugin = 'shotweave@shotweave'
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const market = process.argv[2] || process.cwd()

async function discover() {
  const child = spawn(cli, ['app-server'], {
    env,
    cwd: profile,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const exited = once(child, 'exit')
  let log = ''
  child.stderr.on('data', (d) => {
    log = (log + d).slice(-500)
  })
  const lines = readline.createInterface({ input: child.stdout })
  const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  let id = 0
  function request(method, params) {
    const key = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(method + ' timed out: ' + log)), 22000)
      const receive = (line) => {
        const m = JSON.parse(line)
        if (m.id !== key) return
        clearTimeout(timer)
        lines.off('line', receive)
        if (m.error) reject(Error(JSON.stringify(m.error)))
        else resolve(m.result)
      }
      lines.on('line', receive)
      send({ method, id: key, params })
    })
  }
  try {
    await request('initialize', {
      clientInfo: { name: 'shotweave_test', title: 'ShotWeave Test', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    send({ method: 'initialized' })
    const skills = await request('skills/list', { cwds: [profile], forceReload: true })
    const ours = skills.data
      .flatMap((d) => d.skills)
      .filter((s) => s.pluginId === plugin || s.path.includes('shotweave' + path.sep + 'shotweave'))
    console.log(
      'Codex skills:',
      ours.map((s) => [s.name, s.enabled, s.pluginId]),
    )
    assert.equal(
      ours.length,
      2,
      'Missing plugin skills: ' + JSON.stringify(skills.data.flatMap((d) => d.errors)).slice(0, 300),
    )
    for (const name of ['shotweave', 'shotweave-director'])
      assert(ours.some((s) => s.enabled && s.name.split(':').at(-1) === name))
    const start = await request('thread/start', { cwd: profile, ephemeral: true })
    let m
    for (let retry = 0; retry < 12; retry++) {
      const status = await request('mcpServerStatus/list', {
        threadId: start.thread.id,
        serverName: 'shotweave',
        detail: 'full',
      })
      m = status.data.find((s) => s.name === 'shotweave')
      if (m?.tools?.get_direction) break
      await delay(300)
    }
    console.log(
      'MCP from Codex:',
      m?.pluginId,
      Object.keys(m?.tools || {}).length,
      m?.runtimeStatus,
      m?.toolsError,
    )
    assert(m && m.tools.get_direction && m.tools.open_studio)
  } finally {
    child.stdin.end()
    await Promise.race([exited, delay(2500, undefined, { ref: false })])
    if (child.exitCode === null) child.kill()
  }
}
let app
const client = new Client({ name: 'codex-shotweave-check', version: '1' })
try {
  console.log(run('--version').trim())
  run('plugin', 'marketplace', 'add', market)
  const result = JSON.parse(run('plugin', 'add', plugin, '--json'))
  assert.equal(result.version, version)
  const settings = JSON.parse(run('mcp', 'list', '--json')).filter((s) => s.name === 'shotweave' && s.enabled)
  assert.equal(settings.length, 1)
  const transport = settings[0].transport
  assert.equal(path.resolve(transport.cwd), path.resolve(result.installedPath))
  await discover()
  await client.connect(new StdioClientTransport({ ...transport, env, cwd: transport.cwd }))
  const tools = (await client.listTools()).tools
  assert.match(client.getInstructions(), /镜织短片导演/)
  assert(
    tools.some((t) => t.name === 'record_take_review') &&
      !tools.some((t) => ['shutdown', 'review', 'handoff'].includes(t.name)),
  )
  async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args })
    if (r.isError) throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  app = (await call('open_studio', { show: false })).url
  assert.equal(app, JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'))).url)
  assert.equal((await (await fetch(app + '/ping')).json()).version, version)
  const { project } = await call('create_project', {
    title: '插件试拍',
    shots: [{ title: '递信', dialogue: '甲：终于等到你了。' }],
  })
  const direction = await call('get_direction', { project })
  assert.equal(direction.shots[0].title, '递信')
  assert.equal(direction.manual.trim(), fs.readFileSync('skills/shotweave-director/SKILL.md', 'utf8').trim())
  const p = await call('get_project', { project })
  assert(p.blockers.length && !p.exports.length)
  console.log(
    'Installed ' +
      result.pluginId +
      ' ' +
      version +
      ', ' +
      tools.length +
      ' tools, director guidance, new project and review gates verified.',
  )
} finally {
  await client.close()
  if (app && fs.existsSync(path.join(home, 'bridge.json'))) {
    await fetch(app + '/api', {
      method: 'POST',
      headers: { 'X-ShotWeave': '1' },
      body: JSON.stringify({ name: 'shutdown', args: {} }),
    })
    await delay(550)
  }
  try {
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 180 })
  } catch (e) {
    if (e.code !== 'EBUSY') throw e
    console.warn('Codex still holds its disposable profile', path.basename(profile))
  }
}
