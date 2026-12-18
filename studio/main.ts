import http, { type ServerResponse, type IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { cfg, guard, findProject, mediaPath, home, ensure, id, save, read, switchData } from './base'
import { invoke, url, state, importMedia, returnPicture } from './actions'
import { collection } from './base'
import { imageInstructions } from './images'
import { tools } from './contracts'
import { types } from './media'
import { recover } from './queue'
import { filmFile, importFilm, filmThumb } from './films'
import directorGuide from '../skills/shotweave-director/SKILL.md'
import { levels } from './levels'

const ticket = path.join(home, 'bridge.json')
const host = new URL(url).host
const files: Record<string, string> = { '/': 'index.html', '/app.js': 'app.js', '/app.css': 'app.css' }
function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function stream(req: IncomingMessage, res: ServerResponse, file: string) {
  const ext = path.extname(file).toLowerCase()
  const size = fs.statSync(file).size
  let start = 0,
    end = size - 1
  const range = req.headers.range
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (m) {
      start = m[1] ? +m[1] : Math.max(0, size - Number(m[2]))
      end = m[1] && m[2] ? Math.min(end, +m[2]) : end
    }
    if (!m || start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size })
      res.end()
      return
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  const mime =
    types[ext] ||
    (
      { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' } as Record<
        string,
        string
      >
    )[ext]
  guard(mime, '类型不支持')
  res.writeHead(range ? 206 : 200, {
    'Content-Type': mime,
    'Cache-Control': types[ext] ? 'private,max-age=86400' : 'no-store',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
  })
  if (req.method === 'HEAD') res.end()
  else {
    const f = fs.createReadStream(file, { start, end })
    res.once('close', () => f.destroy())
    f.on('error', () => res.destroy())
    f.pipe(res)
  }
}
async function handler(req: IncomingMessage, res: ServerResponse, token: string) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'",
  )
  guard(
    req.headers.host === host && (!req.headers.origin || req.headers.origin === url),
    '仅允许来自本机工作台的请求',
  )
  const { pathname: route, searchParams: q } = new URL(req.url || '/', url)
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (route === '/ping') return json(res, { app: 'shotweave', pid: process.pid })
    if (route === '/state') return json(res, state())
    const film = /^\/film\/([\w-]+)\/([\w-]+)$/.exec(route)
    if (film) return stream(req, res, (q.has('thumb') ? filmThumb : filmFile)(findProject(film[1]), film[2]))
    if (Object.hasOwn(files, route)) return stream(req, res, path.join(__dirname, 'public', files[route]))
    const m = /^\/media\/([\w-]+)\/([\w-]+)$/.exec(route)
    if (m) return stream(req, res, mediaPath(collection(m[1]), m[2], q.has('thumb')))
    return json(res, {}, 404)
  }
  guard(req.method === 'POST' && req.headers['x-shotweave'] === '1', '无效请求')
  if (route === '/upload') {
    const p = collection(q.get('project') || ''),
      shot = q.get('shot') || undefined
    guard(p.id !== 'global' || (!q.has('task') && !q.has('film') && !shot), '全局库仅支持导入素材')
    guard(!shot || p.shots.some((s) => s.id === shot), '镜头不存在')
    const name = path.basename(q.get('name') || ''),
      ext = path.extname(name).toLowerCase()
    guard(Object.hasOwn(types, ext) && name.length <= 240, '不支持的媒体文件')
    guard(
      Number(req.headers['content-length']) <= (q.has('task') ? 24 * 1024 ** 2 : 8 * 1024 ** 3),
      '文件过大',
    )
    const tmp = path.join(ensure(path.join(cfg.cache, 'uploads')), id() + ext)
    try {
      await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }))
      if (q.has('task')) return json(res, await returnPicture(p, q.get('task')!, {}, tmp))
      if (q.has('film')) return json(res, await importFilm(p, tmp, name))
      return json(res, await importMedia(p, tmp, name, shot))
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    }
  }
  guard(route === '/api' || route === '/agent', '请求路径不存在')
  const ai = route === '/agent'
  if (ai) guard(req.headers.authorization === 'Bearer ' + token, '请重新连接 MCP')
  const chunks: Buffer[] = []
  let len = 0
  for await (const b of req) {
    len += b.length
    guard(len <= (ai ? 33 * 1024 ** 2 : 4e6), '请求过大')
    chunks.push(b)
  }
  const { name, args, client } = JSON.parse(Buffer.concat(chunks).toString())
  guard(typeof name === 'string', '操作名称无效')
  json(res, await invoke(ai ? 'agent' : 'human', name, args, client))
}
function serve() {
  const token = id() + id()
  const server = http.createServer((req, res) =>
    handler(req, res, token).catch((e) => {
      if (res.headersSent) res.destroy()
      else json(res, { error: e.message || String(e) }, 400)
    }),
  )
  server.on('error', (e) => {
    console.error(e.message)
    process.exit(1)
  })
  server.listen(Number(new URL(url).port), '127.0.0.1', () => {
    switchData()
    recover()
    save(ticket, { pid: process.pid, token, url })
    console.log('ShotWeave ' + url)
  })
}
async function ready() {
  try {
    const t = read(ticket, { pid: 0, url: '' })
    const ping = await fetch(url + '/ping', { signal: AbortSignal.timeout(900), redirect: 'error' })
    const r = (await ping.json()) as any
    if (t.url !== url || r.app !== 'shotweave' || r.pid !== t.pid)
      throw Error('端口已被其他实例占用，请检查 SHOTWEAVE_PORT')
    return true
  } catch (e) {
    if ((e as Error).message.startsWith('端口')) throw e
    return false
  }
}
let starting: Promise<void> | undefined
async function launch() {
  if (await ready()) return
  if (starting) return starting
  starting = (async () => {
    const fd = fs.openSync(path.join(home, 'server.log'), 'a')
    const server = spawn(process.execPath, [__filename, 'serve'], {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
    })
    server.unref()
    fs.closeSync(fd)
    for (let i = 0; i < 65; i++) {
      await delay(150)
      if (await ready()) return
    }
    throw Error('工作台启动失败，请检查 ' + path.join(home, 'server.log'))
  })()
  try {
    await starting
  } finally {
    starting = undefined
  }
}
async function rpc(name: string, args: any, gui = false, client?: string) {
  await launch()
  const token = read(ticket, { token: '' }).token
  const r = await fetch(url + (gui ? '/api' : '/agent'), {
    method: 'POST',
    redirect: 'error',
    headers: { 'X-ShotWeave': '1', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args, client }),
  })
  const data = (await r.json()) as any
  if (!r.ok) throw Error(data.error)
  return data
}
async function mcp() {
  const server = new McpServer(
    { name: 'shotweave', version: '0.3.0' },
    {
      instructions:
        '用 open_studio 打开工作台。先查 pending_work 和 get_cast。生图用 list_image_tasks → claim_image_task → 调用客户端生图工具 → complete_image_task。' +
        imageInstructions +
        ' 回复意见用 respond_to_note。不得自行审核。\n' +
        directorGuide,
    },
  )
  for (const [name, t] of Object.entries(tools)) {
    server.registerTool(name, { description: t.desc, inputSchema: t.shape.shape }, async (args: any) => {
      try {
        // Level analysis runs on the returned clip. Reuse the exact preview the client hears.
        const { levels: measure, ...preview } = name === 'inspect_voice' ? args : {}
        const result = await rpc(
          name,
          name === 'inspect_voice' ? preview : args,
          false,
          server.server.getClientVersion()?.name,
        )
        if (name === 'inspect_frame')
          return { content: [{ type: 'image' as const, data: result.data, mimeType: result.mimeType }] }
        if (name === 'inspect_voice') {
          const clip = { type: 'audio' as const, data: result.data, mimeType: result.mimeType }
          if (!measure) return { content: [clip] }
          const reading = levels(result.data, args.time ?? 0)
          return { content: [clip, { type: 'text' as const, text: JSON.stringify(reading) }] }
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }
      }
    })
  }
  await server.connect(new StdioServerTransport())
}
async function main() {
  switch (process.argv[2]) {
    case 'serve':
      return serve()
    case 'mcp':
      return mcp()
    case 'start':
      await launch()
      console.log(url)
      break
    default:
      console.log((await rpc('open_studio', { show: true }, true)).url)
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
