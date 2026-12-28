import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
export type Event = { method: string; params: any }
export type Rpc = (method: string, params: object) => Promise<any>
export type Listen = (fn: (e: Event) => void) => void
// No shell, no project executable lookup, no login or API-key fallback.
function command() {
  if (process.env.SHOTWEAVE_CODEX) return [process.env.SHOTWEAVE_CODEX]
  if (process.platform !== 'win32') return ['codex']
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute)
  for (const dir of dirs) {
    const exe = path.join(dir, 'codex.exe')
    if (fs.existsSync(exe)) return [exe]
  }
  for (const dir of dirs) {
    const js = path.join(dir, 'node_modules/@openai/codex/bin/codex.js')
    if (fs.existsSync(js)) return [process.execPath, js]
  }
  throw Error('找不到 Codex CLI。请安装 Codex 并使用 ChatGPT 登录，或设置 SHOTWEAVE_CODEX 后重启镜织。')
}

export async function codexSession<T>(
  feature: 'image' | 'sound' | 'lyrics',
  problem: (reason: unknown) => string,
  signal: AbortSignal,
  work: (cwd: string, rpc: Rpc, listen: Listen) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted()
  const [exe, ...prefix] = command()
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-' + feature + '-'))
  const args = [
    ...prefix,
    'app-server',
    ...(feature !== 'sound' ? ['--disable', 'plugins', '--disable', 'apps'] : []),
    '--disable',
    'shell_tool',
    '--disable',
    'multi_agent',
    '-c',
    'web_search="disabled"',
  ]
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: 'pipe' })
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  child.stderr.resume()
  const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  let next = 0,
    onEvent: (event: Event) => void = () => {}
  const pending = new Map<number, (m: any) => void>()
  const rpc: Rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(
        () => {
          pending.delete(id)
          reject(Error('Codex 响应超时 · ' + method))
        },
        method === 'mcpServer/tool/call' ? 180000 : 45000,
      )
      timer.unref()
      pending.set(id, (m) => {
        clearTimeout(timer)
        pending.delete(id)
        if (m.error) reject(Error(problem(m.error.message)))
        else resolve(m.result)
      })
      if (signal.aborted) return pending.get(id)?.({ error: { message: 'cancelled' } })
      send({ id, method, params })
    })
  let stop: (err: Error) => void
  const interrupted = new Promise<never>((_, reject) => {
    stop = reject
  })
  const abort = () => stop(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const disconnected = () => stop(Error('Codex 已断开，请确认本机 CLI 可运行并已登录。'))
  child.once('error', disconnected)
  child.once('exit', disconnected)
  child.stdin.on('error', disconnected)
  lines.on('line', (line) => {
    try {
      const m = JSON.parse(line)
      if (!m.method) pending.get(m.id)?.(m)
      else if (m.id != null)
        send({ id: m.id, error: { code: -32601, message: 'Interactive requests are not supported' } })
      else onEvent(m)
    } catch {
      stop(Error('Codex 响应格式异常，请升级 CLI。'))
    }
  })
  async function run() {
    await rpc('initialize', {
      clientInfo: { name: 'shotweave_' + feature, title: 'ShotWeave ' + feature, version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    send({ method: 'initialized' })
    return work(cwd, rpc, (fn) => (onEvent = fn))
  }
  try {
    return await Promise.race([run(), interrupted])
  } finally {
    signal.removeEventListener('abort', abort)
    for (const finish of pending.values()) finish({ error: { message: 'closed' } })
    child.stdin.end()
    await Promise.race([exited, delay(1800, undefined, { ref: false })])
    if (child.exitCode === null) child.kill()
    lines.close()
    child.stdin.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
    try {
      fs.rmdirSync(cwd)
    } catch {
      /* Leave non-empty directories intact. */
    }
  }
}
