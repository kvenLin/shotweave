import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:net'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { cfg, guard, home, read } from './base'
import { lease } from './lease'
import { version } from '../package.json'

export { version }
export const ticket = path.join(home, 'bridge.json')
type Address = { url: string; pid: number; token: string }
type Service = Address & { version?: string; busy?: boolean }
export function newer(candidate: string, existing = '0.3.0') {
  if (![candidate, existing].every((v) => /^\d+\.\d+\.\d+$/.test(v))) return false
  const right = existing.split('.').map(Number)
  for (const [i, n] of candidate.split('.').map(Number).entries()) if (n !== right[i]) return n > right[i]
  return false
}

async function localJson(url: string, options: RequestInit = {}) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3500), ...options })
  if (!res.ok) throw Object.assign(Error('本地服务响应异常，未切换版本'), { status: res.status })
  return res.json() as Promise<any>
}

// Never forward the workspace token to a server found by port scanning.
async function current(retries = 4): Promise<Service | null> {
  const t = read<Address | null>(ticket, null)
  if (!t) return null
  guard(
    /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(t.url) && t.token && Number.isInteger(t.pid),
    '无效的工作台连接记录',
  )
  let health
  try {
    // A retiring server can still respond on a previously accepted keep-alive socket.
    // Drop it after each probe so the next one reaches the current owner of the port.
    health = await localJson(t.url + '/ping', { headers: { Connection: 'close' } })
  } catch (e) {
    const code = (e as { cause?: NodeJS.ErrnoException }).cause?.code
    // During handoff the old PID can still answer an in-flight /ping with HTTP 400
    // before closing the old connection. Re-read the ticket on the next probe.
    // Only retry this read-only probe. Never replay a submitted tool call.
    if (
      retries > 0 &&
      ((e as { status?: number }).status === 400 ||
        ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(code || ''))
    ) {
      // A concurrent startup can span multiple probes on a busy machine.
      await delay(90 * (5 - retries))
      return current(retries - 1)
    }
    if (code === 'ECONNREFUSED') return null
    // A different program may have taken a stale port. Don't replace a slow, live service.
    if (!alive(t.pid)) return null
    throw e
  }
  if (health.app !== 'shotweave' || health.pid !== t.pid) {
    if (retries > 0 && read<Address | null>(ticket, null)?.pid !== t.pid) return current(retries - 1)
    guard(!alive(t.pid), '工作台端口与记录不一致')
    return null
  }
  return { ...t, version: health.version, busy: health.busy }
}
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export const studioAddress = new URL('http://127.0.0.1')

// Bind the actual HTTP server. A separate probe leaves a race between
// releasing the port and the detached workbench claiming it on Windows.
export async function listenLocal(server: Server) {
  const preferred = Number(process.env.SHOTWEAVE_PORT || 17873)
  guard(Number.isInteger(preferred) && preferred > 0 && preferred <= 65535, '无效的 SHOTWEAVE_PORT')
  for (let n = preferred; n <= Math.min(preferred + 49, 65535); n++) {
    try {
      await once(server.listen(n, '127.0.0.1'), 'listening')
      studioAddress.port = String(n)
      return studioAddress.origin
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw e
    }
  }
  throw Error('工作台端口附近没有可用端口')
}

function spawnLocal(args: string[], port?: number) {
  const fd = fs.openSync(path.join(home, 'server.log'), 'a')
  try {
    const child = spawn(process.execPath, [__filename, ...args], {
      cwd: home,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, SHOTWEAVE_HOME: home, ...(port ? { SHOTWEAVE_PORT: String(port) } : {}) },
    })
    child.on('error', (e) => console.error('镜织后台服务启动失败', e.message))
    child.unref()
    return child
  } finally {
    fs.closeSync(fd)
  }
}

// The previous portable release predates the authenticated handoff. Its
// own exit command checks the full queue again, including paused work.
async function retire(old: Service) {
  if (old.busy) return false
  for (const part of [
    __filename,
    'enhance.py',
    'repair.py',
    'pose.py',
    'public/index.html',
    'public/app.js',
    'public/app.css',
  ]) {
    fs.accessSync(path.resolve(__dirname, part), fs.constants.R_OK)
  }
  const headers = {
    'X-ShotWeave': '1',
    Authorization: 'Bearer ' + old.token,
    'Content-Type': 'application/json',
  }
  if (!old.version) {
    const state = await localJson(old.url + '/state')
    guard(state.config?.data === cfg.data && Array.isArray(state.jobs), '旧版工作台目录不匹配')
    if (state.jobs.some((j: { state: string }) => ['running', 'queued'].includes(j.state))) return false
    const verify = await current()
    guard(verify?.pid === old.pid && verify.token === old.token, '旧版工作台连接已变化')
    const result = await fetch(old.url + '/api', {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({ name: 'shutdown', args: {} }),
    })
    if (!result.ok) {
      const detail = (await result.json()) as { error?: string }
      if (detail.error?.includes('任务进行中')) return false
      throw Error('旧版工作台未能安全退出')
    }
  } else {
    const result = await localJson(old.url + '/handoff', {
      method: 'POST',
      headers: { ...headers, 'X-ShotWeave-Version': version },
    })
    if (!result.ready) return false
  }
  for (let i = 0; i < 120; i++) {
    if (!alive(old.pid)) return true
    await delay(75)
  }
  throw Error('等待工作台安全退出超时，未启动第二个实例')
}

async function boot(preferred: number) {
  const child = spawnLocal(['serve'], preferred)
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    await delay(100)
    const t = read<Address | null>(ticket, null)
    if (child.pid && t?.pid === child.pid) {
      const ready = await current()
      if (ready?.pid === child.pid) return ready
    }
  }
  throw Error('工作台启动失败，请检查 ' + path.join(home, 'server.log'))
}

let lastWatcher = 0
async function reconcile(mode: 'connect' | 'check' | 'wait') {
  const running = await current()
  if (!running && mode !== 'connect') return null
  if (running && !newer(version, running.version)) return running
  const release = await lease(home, 'start', 20000)
  guard(release, '镜织正在更新，请稍后重试')
  try {
    const old = await current()
    if (!old && mode !== 'connect') return null
    if (old) {
      if (!newer(version, old.version)) return old
      if (!(await retire(old))) {
        if (mode !== 'wait' && Date.now() - lastWatcher > 20000) {
          lastWatcher = Date.now()
          spawnLocal(['wait-upgrade'])
        }
        return old
      }
    }
    return await boot(old ? Number(new URL(old.url).port) : Number(process.env.SHOTWEAVE_PORT || 17873))
  } finally {
    release()
  }
}

export async function waitForUpgrade() {
  const release = await lease(home, 'watch-' + version)
  if (!release) return
  try {
    for (;;) {
      await delay(1400)
      const result = await reconcile('wait')
      if (!result || !newer(version, result.version)) return
    }
  } finally {
    release()
  }
}

export async function checkUpgrade() {
  if (fs.existsSync(ticket)) await reconcile('check')
}
let starting: Promise<Service> | undefined
export function launch() {
  return (starting ??= (async () => {
    try {
      const service = await reconcile('connect')
      guard(service, '无法连接镜织')
      return service
    } finally {
      starting = undefined
    }
  })())
}
