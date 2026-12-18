// Used only by the explicit setup command and the isolated integration test.
// The MCP server never starts a Codex client or grants itself permissions.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import readline from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

function command() {
  if (process.env.SHOTWEAVE_CODEX) return [process.env.SHOTWEAVE_CODEX]
  if (process.platform !== 'win32') return ['codex']
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute)
  const native = dirs.map((d) => path.join(d, 'codex.exe')).find((file) => existsSync(file))
  if (native) return [native]
  // An npm install puts a .cmd shim on PATH. Launch its JS entry without a shell.
  const npm = dirs
    .map((d) => path.join(d, 'node_modules/@openai/codex/bin/codex.js'))
    .find((file) => existsSync(file))
  if (npm) return [process.execPath, npm]
  throw Error('找不到 Codex CLI。请安装 Codex 或指定 SHOTWEAVE_CODEX 可执行文件路径。')
}
const [cli, ...prefix] = command()
export const runCodex = (args, options = {}) =>
  execFileSync(cli, [...prefix, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
    ...options,
  })

export async function withCodex({ env, cwd, args = [], onMessage }, run) {
  const child = spawn(cli, [...prefix, 'app-server', ...args], { env, cwd, windowsHide: true })
  const exited = once(child, 'exit').catch(() => {})
  const lines = readline.createInterface({ input: child.stdout })
  const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  let id = 0
  const pending = new Map()
  function request(method, params) {
    const key = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Codex timeout: ' + method)), 22000)
      pending.set(key, (error, data) => {
        clearTimeout(timer)
        pending.delete(key)
        if (error) reject(error)
        else resolve(data)
      })
      send({ method, id: key, params })
    })
  }
  function fail(error) {
    for (const finish of pending.values()) finish(error)
  }
  child.stderr.resume()
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.on('exit', () => fail(Error('Codex app-server exited')))
  lines.on('line', (line) => {
    const m = JSON.parse(line)
    if (!m.method) return pending.get(m.id)?.(m.error && Error(m.error.message), m.result)
    if (onMessage) onMessage(m, send)
    else if (m.id != null) send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } })
  })
  try {
    await request('initialize', {
      clientInfo: { name: 'shotweave_setup', title: 'ShotWeave', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    send({ method: 'initialized' })
    return await run(request)
  } finally {
    child.stdin.end()
    await Promise.race([exited, delay(2500, undefined, { ref: false })])
    if (child.exitCode === null) child.kill()
    // Background processes started by Codex can inherit its pipes on Windows.
    // Release our handles once the RPC session is over.
    lines.close()
    child.stdin.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
  }
}
