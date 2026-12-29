import { createHash } from 'node:crypto'
import http, { type ServerResponse, type IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import fs from 'node:fs'
import path from 'node:path'
import {
  checkUpgrade,
  launch,
  listenLocal,
  newer,
  studioAddress,
  ticket,
  version,
  waitForUpgrade,
} from './lifecycle'
import { lease } from './lease'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  cfg,
  projects,
  withWorkspace,
  configFile,
  migrateEngine,
  guard,
  findProject,
  mediaPath,
  home,
  ensure,
  id,
  save,
  switchData,
  jobs,
  reserveData,
} from './base'
import { invoke, state, importMedia, returnPicture, imageWorker } from './actions'
import { recoverImages } from './image-worker'
import { holdProject } from './project-manager'
import { collection } from './base'
import { imageInstructions } from './images'
import { tools } from './contracts'
import policy from '../plugins/shotweave/tool-policy.json'
import { types } from './media'
import { recover, pending, queueView, listeners } from './queue'
import { filmFile, importFilm, filmThumb } from './films'
import { publisher, coverFile } from './publisher'
import directorGuide from '../skills/shotweave-director/SKILL.md'
import { levels } from './levels'

let inFlight = 0
let retiring = false
// A visible creator page can contain an unfinished form. Let the user close it before handing off the profile.
const busy = () =>
  inFlight > 0 ||
  jobs.some((j) => pending(j) && !j.reviewWait) ||
  imageWorker.busy ||
  publisher.busy ||
  publisher.hasWindow
const staticFiles = new Map<string, Buffer>()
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
  const mime = types[ext]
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
    inFlight++
    res.once('close', () => {
      inFlight--
      f.destroy()
    })
    f.on('error', () => res.destroy())
    f.pipe(res)
  }
}
const endStreams = new Set<() => void>()
function queueStream(res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  let timer: NodeJS.Timeout | undefined
  const flush = () => {
    timer = undefined
    if (!res.writableNeedDrain) res.write('data: ' + JSON.stringify(queueView(jobs, 0)) + '\n\n')
  }
  const send = () => {
    if (!timer) timer = setTimeout(flush, 100)
  }
  const close = () => res.end()
  const pulse = setInterval(() => {
    if (jobs.some((j) => j.state === 'running')) send()
  }, 1000)
  listeners.add(send)
  endStreams.add(close)
  res.once('close', () => {
    listeners.delete(send)
    endStreams.delete(close)
    clearInterval(pulse)
    clearTimeout(timer)
  })
  flush()
}
async function handler(req: IncomingMessage, res: ServerResponse, token: string, server: http.Server) {
  const { host, origin: url } = studioAddress
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'",
  )
  guard(
    req.headers.host === host && (!req.headers.origin || req.headers.origin === url),
    '仅允许来自本机工作台的请求',
  )
  const { pathname: route, searchParams: q } = new URL(req.url || '/', url)
  if (retiring) {
    // Older clients may keep probing this socket while server.close() drains it.
    res.setHeader('Connection', 'close')
    throw Error('镜织正在切换版本，请稍后重试')
  }
  if (route === '/handoff' && req.method === 'POST') {
    guard(
      !req.headers.origin &&
        req.headers.authorization === 'Bearer ' + token &&
        req.headers['x-shotweave'] === '1',
      '无效的更新请求',
    )
    guard(newer(String(req.headers['x-shotweave-version']), version), '仅支持较新版本接管')
    if (busy()) return json(res, { ready: false })
    retiring = true
    res.setHeader('Connection', 'close')
    json(res, { ready: true })
    for (const close of endStreams) close()
    server.close()
    return
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (route === '/ping') return json(res, { app: 'shotweave', pid: process.pid, version, busy: busy() })
    if (route === '/queue-events' && req.method === 'GET') return queueStream(res)
    if (route === '/state')
      return withWorkspace(q.get('space') || '', () => json(res, { ...state(), release: version }))
    const cover = /^\/publication-cover\/([\w-]+)\/([a-f0-9-]{36})$/.exec(route)
    if (cover) return stream(req, res, coverFile(findProject(cover[1]).id, cover[2]))
    const film = /^\/film\/([\w-]+)\/([\w-]+)$/.exec(route)
    if (film) return stream(req, res, (q.has('thumb') ? filmThumb : filmFile)(findProject(film[1]), film[2]))
    if (Object.hasOwn(files, route)) {
      const type = route === '/' ? 'text/html' : route === '/app.css' ? 'text/css' : 'text/javascript'
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(staticFiles.get(route))
    }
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
    const release = holdProject(p.id)
    try {
      await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }))
      if (q.has('task')) return json(res, await returnPicture(p, q.get('task')!, {}, tmp))
      if (q.has('film')) return json(res, await importFilm(p, tmp, name))
      return json(res, await importMedia(p, tmp, name, shot))
    } finally {
      release()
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
  const { name, args, client, space } = JSON.parse(Buffer.concat(chunks).toString())
  if (name === 'start_imagegen') guard(!ai && req.headers.origin === url, '请从本机镜织工作台发起生图')
  guard(typeof name === 'string', '操作名称无效')
  if (name.startsWith('publish_') && name !== 'publish_global')
    guard(!ai && req.headers.origin === url, '仅可从本机镜织工作台手动操作发布')
  const release =
    typeof args?.project === 'string' &&
    !['delete_project', 'delete_takes', 'rename_project', 'list_image_tasks'].includes(name)
      ? holdProject(args.project)
      : undefined
  try {
    json(res, await withWorkspace(space, () => invoke(ai ? 'agent' : 'human', name, args, client)))
  } finally {
    release?.()
  }
}
async function serve() {
  guard(await lease(home, 'service'), '这个镜织工作区已有服务')
  // Several Codex clients can load this module together. Only the workspace
  // owner may publish the first config, before any queued work can start.
  if (migrateEngine || !fs.existsSync(configFile)) save(configFile, cfg)
  const reservation = await reserveData(cfg.data)
  reservation?.commit()
  for (const [route, name] of Object.entries(files))
    staticFiles.set(route, fs.readFileSync(path.join(__dirname, 'public', name)))
  const token = id() + id()
  const server = http.createServer((req, res) => {
    const track = req.method === 'POST' && req.url !== '/handoff'
    if (track) inFlight++
    handler(req, res, token, server)
      .catch((e) => {
        if (res.headersSent) res.destroy()
        else json(res, { error: e.message || String(e) }, 400)
      })
      .finally(() => {
        if (track) inFlight--
      })
  })
  const url = await listenLocal(server)
  server.on('error', (e) => {
    console.error(e.message)
    process.exit(1)
  })
  try {
    switchData()
    recoverImages()
    for (const pid of projects.keys()) imageWorker.resume(pid)
    recover()
    save(ticket, { pid: process.pid, token, url, version })
    console.log('ShotWeave ' + url)
  } catch (e) {
    server.close()
    throw e
  }
}
// Stable for a Codex thread when supplied by the host; otherwise isolate
// each stdio connection. A console URL also survives a service restart.
const transportSpace = createHash('sha256')
  .update(process.env.CODEX_THREAD_ID || id())
  .digest('hex')
  .slice(0, 32)
async function rpc(name: string, args: any, gui = false, client?: string) {
  const { token, url, version: serving } = await launch()
  const r = await fetch(url + (gui ? '/api' : '/agent'), {
    method: 'POST',
    redirect: 'error',
    headers: { 'X-ShotWeave': '1', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args, client, space: gui ? undefined : transportSpace }),
  })
  const data = (await r.json()) as any
  if (!r.ok && newer(version, serving) && data.error?.includes('该入口不支持'))
    throw Error('旧版工作台仍在处理任务。队列空闲后会自动升级，届时可使用这个工具。')
  if (!r.ok) throw Error(data.error)
  return data
}
async function mcp() {
  const server = new McpServer(
    { name: 'shotweave', version },
    {
      instructions:
        '镜织用法先 search_docs 再 read_doc。分镜设计、参考风格和图片质检用 get_art_direction。需要电影美术时加载 shotweave-art-director。启用美术后逐张 inspect_art 看实际图像，按实证 record_art_review。个人风格保存和重试授权归用户。用 open_studio(page=workflow) 打开当前会话的独立制作控制台。先 get_workflow 读交接，按用户要求 configure_workflow，默认协作。待审核任务会自动续排，请勿重复提交或代审。用 get_workflow(afterRevision,waitSeconds) 等待人工决定。每次创作先查 list_projects、pending_work 和 get_cast 的 casting。核对目标项目 rights，生成图片或封面需 generate_image，生成视频、超分或修复接戏需 generate_video。权限不足提示用户在「AI 接入」开启对应项目权限。' +
        ' 原曲换词和恶搞用 shotweave-relyric 技能。只取用户提供的音视频。inspect_music 传 source 检查本机环境。relyric_music 先 analyze，list_jobs 完成后重读 inspect_music(source).relyric.guide，按唱句自行写新词，再 sing 生成候选，需 generate_music 权限。' +
        ' 原创音频用 open_studio(page=music)。先 inspect_music 传 intent={kind,duration,provider:"auto"}，按用户指定和 route.ready 选择 route.tool。纯音乐 instrumental、音效 effect 和环境声 ambience 优先 generate_sound（ChatGPT Sound，需同名项目权限），本机、演唱 vocals 或超过 180 秒的音乐选 generate_music（ACE，需独立权限）。只写必要声音描述，不传剧本或私有数据。list_jobs 跟踪，sound.recoverable 才用 recover_sound 查原任务，拦截或结果不明时不重发、不换工具。用 inspect_voice 试听，edit_music 混音、create_mv_shots 拆镜。保持主音乐连续，音频引导不保证口型同步。' +
        '优先复用已确认角色，用 import_global(matchScript=true) 补齐，不重做待确认项。只给 missingPortraits 和 missingVoices 补缺。生图用 list_image_tasks → claim_image_task → 调用客户端生图工具 → complete_image_task。' +
        imageInstructions +
        ' 用户要把已经剪好的本地视频入库时，读取 get_project.inbox，放入 H.264 MP4 后调用 import_film。按需用 set_film_covers 设置共用或分平台封面，再查 list_films 核对。入库不授权定稿、导出或发稿。' +
        ' 拍前查 get_direction 的 coach。回填后主动查 pending_work 的 unreviewedTakes，用 get_direction(shot,screen:{take}) 看画面、听原声，用 record_take_review 写 lesson。保留人工观察。先试剪，获准才按预算用同一个 retake 依次 inspect_prompt 和 generate_shot。重复问题停止。' +
        ' 新人物表演镜头优先多参考、Pika 六步单采、quality=large。沿用用户指定精度、预算和已有镜头设置。分别指定造型、神态、场景参考，单镜保持光线一致，写清动作起因、视线落点和收势。' +
        ' 拍前按模式检查三段或六段提示词与实际帧数。用 edit_shot 合并原 tuning 设置采样、对白留量、落点与骨架。单采 split=single，双采先查 selflift，Turbo 用 7+1 或 6+2，Pika 用 5+1 或 4+2。quality 指最终尺寸。按同种子逐档对照，指定多候选才传 seeds，保留现有选片。' +
        ' 评动作、口型、卡顿时用 inspect_video 读取普通候选或项目视频，不需动作引导。先以 8 或 12 fps 定位，再省略 fps 连看关键区间，按 next 传 offset 续页。记录原生帧号和秒数。' +
        ' 已获准使用动作引导时用 analyze_motion 看切点和造型，prepare_motion 逐镜绑定，生成后用 inspect_motion 看接触前后和远人。单人局部错位用 inspect_pose 看骨架和遮罩，有拍摄授权时以相同 pose 和 quality 预览原文再入队，复核后记录意见。' +
        ' 默认独立引擎由镜织安装和升级，无需外部桌面程序或服务。核对 inspect_environment 的 runtime 和预算，安装前须单独确认，保留模型目录。所有视频（包括多参考 NVFP4）与超分用 generate_shot 入队，禁止用外部 CLI 或 Tela 绕过队列。list_jobs 跟踪，open_studio(page=queue) 查看进度。回复意见用 respond_to_note。不得自行审核。\n' +
        directorGuide,
    },
  )
  for (const name of Object.keys(tools) as (keyof typeof tools)[]) {
    const t = tools[name]
    const effect = policy[name]
    const annotations = {
      readOnlyHint: effect === 'read',
      idempotentHint: effect === 'read',
      destructiveHint: !['read', 'open', 'add'].includes(effect),
      openWorldHint:
        effect === 'install' ||
        name === 'inspect_environment' ||
        name === 'setup_plan' ||
        name === 'generate_sound' ||
        name === 'recover_sound' ||
        name === 'inspect_music',
    }
    const schema = { description: t.desc, inputSchema: t.shape.shape, annotations }
    server.registerTool(name, schema, async (args: any) => {
      try {
        // Level analysis runs on the returned clip. Reuse the exact preview the client hears.
        const { levels: measure, ...preview } = name === 'inspect_voice' ? args : {}
        const result = await rpc(
          name,
          name === 'inspect_voice' ? preview : args,
          false,
          server.server.getClientVersion()?.name,
        )
        if (name === 'analyze_motion' || name === 'inspect_motion' || name === 'inspect_pose')
          return {
            content: [
              { type: 'text' as const, text: JSON.stringify(result.report) },
              { type: 'image' as const, data: result.image, mimeType: 'image/png' },
            ],
          }
        if (name === 'inspect_transition')
          return {
            content: [
              { type: 'text' as const, text: JSON.stringify(result.report) },
              { type: 'image' as const, data: result.image, mimeType: 'image/png' },
              { type: 'audio' as const, data: result.audio, mimeType: 'audio/wav' },
            ],
          }
        if (
          (name === 'get_direction' || name === 'inspect_video' || name === 'inspect_art') &&
          result.images &&
          result.report
        )
          return {
            content: [
              { type: 'text' as const, text: JSON.stringify(result.report) },
              ...result.images.map((data: string) => ({
                type: 'image' as const,
                data,
                mimeType: result.report.format === 'png' ? 'image/png' : 'image/jpeg',
              })),
              ...(result.audio
                ? [{ type: 'audio' as const, data: result.audio, mimeType: 'audio/wav' }]
                : []),
            ],
          }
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
  server.server.oninitialized = () => {
    void checkUpgrade().catch((e) => console.error(e.message))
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
      console.log((await launch()).url)
      break
    case 'wait-upgrade':
      await waitForUpgrade()
      break
    case 'check-upgrade':
      await checkUpgrade()
      break
    default:
      console.log((await rpc('open_studio', { show: true }, true)).url)
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
