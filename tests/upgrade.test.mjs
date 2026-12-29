import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

const execute = promisify(execFile)
const file = path.resolve('dist/main.cjs')
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
const working = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-upgrade-'))
const packageFile = path.resolve('package.json')
const older = '0.3.99'
const fixture = path.join(working, 'old/main.cjs')

// Bundle a genuinely older service with the same protocol; avoid changing
// user state, force-killing jobs or adding a version override to the product.
test.before(async () => {
  fs.cpSync('dist', path.dirname(fixture), { recursive: true })
  await build({
    entryPoints: ['studio/main.ts'],
    platform: 'node',
    loader: { '.md': 'text' },
    format: 'cjs',
    bundle: true,
    target: 'node22',
    outfile: fixture,
    plugins: [
      {
        name: 'test-release',
        setup(b) {
          b.onLoad({ filter: /package\.json$/ }, (args) => {
            if (args.path === packageFile)
              return { contents: JSON.stringify({ version: older }), loader: 'json' }
          })
        },
      },
    ],
  })
})
test.after(async () => {
  await fs.promises.rm(working, { recursive: true, force: true, maxRetries: 4 })
})

function workspace(t, name, port) {
  const home = path.join(working, name)
  fs.mkdirSync(home)
  const env = { ...process.env, SHOTWEAVE_HOME: home, SHOTWEAVE_PORT: String(port) }
  const ticket = () => JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8'))
  async function start(binary = file, alternate = port) {
    const r = await execute(process.execPath, [binary, 'start'], {
      env: { ...env, SHOTWEAVE_PORT: String(alternate) },
      windowsHide: true,
      timeout: 25000,
    })
    return r.stdout.trim()
  }
  async function post(name, args = {}) {
    const r = await fetch(ticket().url + '/api', {
      method: 'POST',
      headers: { 'X-ShotWeave': '1' },
      body: JSON.stringify({ name, args }),
    })
    const v = await r.json()
    if (!r.ok) throw Error(v.error)
    return v
  }
  async function ping() {
    return (await fetch(ticket().url + '/ping')).json()
  }
  t.after(async () => {
    if (!fs.existsSync(path.join(home, 'bridge.json'))) return
    const running = await ping().catch(() => null)
    if (running?.pid !== ticket().pid) return
    for (const j of (await post('list_jobs')).filter((j) => j.state === 'queued'))
      await post('cancel_job', { job: j.id })
    await post('shutdown')
    await delay(500)
  })
  return { start, post, ping, ticket, home }
}
const randomPort = () => 30000 + Math.floor(Math.random() * 25000)

async function probeHandoff(t, name, refuse) {
  const calls = []
  const server = http.createServer((req, res) => {
    calls.push(req.method + ' ' + req.url)
    const refused = refuse(req, calls.length)
    if (refused) res.writeHead(400)
    res.end(
      JSON.stringify(
        refused
          ? { error: '镜织正在切换版本，请稍后重试' }
          : { app: 'shotweave', pid: process.pid, version, busy: false },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const home = path.join(working, name)
  fs.mkdirSync(home)
  const url = 'http://127.0.0.1:' + server.address().port
  fs.writeFileSync(
    path.join(home, 'bridge.json'),
    JSON.stringify({ url, pid: process.pid, token: 'isolated' }),
  )
  const result = await execute(process.execPath, [file, 'start'], {
    env: { ...process.env, SHOTWEAVE_HOME: home },
    windowsHide: true,
    timeout: 10000,
  })
  assert.equal(result.stdout.trim(), url)
  return calls
}

test('A retiring service can refuse several health probes without replaying any command', async (t) => {
  const calls = await probeHandoff(t, 'probe', (_, attempt) => attempt <= 3)
  assert.deepEqual(calls, Array(4).fill('GET /ping'))
})

test('A late health probe leaves the retiring HTTP connection before retrying the same port', async (t) => {
  // Simulate an already accepted connection that can only return 400 during handoff.
  // A new connection to the same port reaches the replacement service.
  let retiring
  const calls = await probeHandoff(t, 'old-connection', (req) => {
    retiring ??= req.socket
    return req.socket === retiring
  })
  assert.deepEqual(calls, ['GET /ping', 'GET /ping'])
})

test('Concurrent clients avoid a foreign port and reuse the same workspace across port preferences', async (t) => {
  const foreign = net.createServer((socket) => socket.destroy())
  foreign.listen(0, '127.0.0.1')
  await once(foreign, 'listening')
  t.after(() => foreign.close())
  const port = foreign.address().port
  const { start, ticket, ping, post, home } = workspace(t, 'shared', port)
  // Let every client finish before cleanup, even when one client fails to start.
  const results = await Promise.allSettled([start(), start(), start(), start()])
  const urls = results.map((r) => {
    if (r.status === 'fulfilled') return r.value
    const log = path.join(home, 'server.log')
    if (fs.existsSync(log)) t.diagnostic(fs.readFileSync(log, 'utf8').slice(-1200))
    throw r.reason
  })
  assert.equal(new Set(urls).size, 1)
  const config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
  assert.equal(config.data, path.join(home, 'projects'))
  assert(!fs.readdirSync(home).some((name) => name.startsWith('config.json.')))
  assert.notEqual(urls[0], 'http://127.0.0.1:' + port)
  assert.equal((await post('open_studio', { show: false })).url, urls[0])
  const { pid } = ticket()
  assert.equal((await ping()).version, version)
  assert.equal(await start(file, randomPort()), urls[0])
  assert.equal(ticket().pid, pid)
  const second = workspace(t, 'other', randomPort())
  await second.start()
  await assert.rejects(second.post('config', { data: path.join(home, 'projects') }), /已由另一/)
  assert(
    !(
      await fetch(urls[0] + '/handoff', {
        method: 'POST',
        headers: { 'X-ShotWeave': '1', 'X-ShotWeave-Version': '99.0.0' },
      })
    ).ok,
  )
  assert.equal((await ping()).pid, pid)
})
test('A release hands off the same port, preserves project state and never downgrades', async (t) => {
  const { start, post, ping, ticket } = workspace(t, 'upgrade', randomPort())
  const url = await start(fixture)
  const old = await ping()
  assert.equal(old.version, older)
  const { project } = await post('create_project', { title: '不覆盖剪辑', idea: '回家的路' })
  const before = await post('get_project', { project })
  // Let all contenders finish before the cleanup hook reads the new service ticket.
  const clients = await Promise.allSettled([start(), start(), start()])
  for (const client of clients) {
    if (client.status === 'rejected') throw client.reason
    assert.equal(client.value, url)
  }
  const next = await ping()
  assert.notEqual(old.pid, next.pid)
  assert.equal(next.version, version)
  assert.deepEqual(await post('get_project', { project }), before)
  assert.equal(await start(fixture), url)
  assert.equal(ticket().pid, next.pid)
})
test('An in-flight request completes on the previous version before handoff', async (t) => {
  const { start, post, ticket, ping } = workspace(t, 'poll', randomPort())
  const url = await start(fixture)
  const { project } = await post('create_project', { title: '图片待办', idea: '两盏灯。' })
  const old = ticket()
  const poll = post('list_image_tasks', { project, waitSeconds: 2 })
  for (let n = 0; n < 12 && !(await ping()).busy; n++) await delay(30)
  assert.equal((await ping()).busy, true)
  assert.equal(await start(), url)
  assert.equal(ticket().pid, old.pid)
  assert.deepEqual((await poll).tasks, [])
  for (let n = 0; n < 65 && ticket().pid === old.pid; n++) await delay(150)
  assert.equal((await ping()).version, version)
})
test('A paused H3 queue survives update and the detached watcher upgrades when idle', async (t) => {
  const { start, post, ticket, ping } = workspace(t, 'busy', randomPort())
  const url = await start(fixture)
  await post('config', { paused: true })
  const {
    project,
    shots: [shot],
  } = await post('create_project', { title: '测试', workflow: { mode: 'auto' }, idea: '雨中抬眼。' })
  const { job } = await post('generate_shot', { project, shot, kind: 'video' })
  const old = ticket()
  assert.equal((await ping()).busy, true)
  assert.equal(await start(), url)
  await delay(1750)
  assert.equal((await ping()).pid, old.pid)
  assert.equal((await post('list_jobs', { job }))[0].state, 'queued')
  await post('cancel_job', { job })
  for (let n = 0; n < 65 && ticket().pid === old.pid; n++) await delay(150)
  assert.equal(ticket().url, url)
  assert.equal((await ping()).version, version)
  assert.equal((await post('list_jobs', { job }))[0].state, 'cancelled')
})
