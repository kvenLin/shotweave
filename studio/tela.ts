import path from 'node:path'
import fs from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { cfg, guard, mediaPath, run, type Run } from './base'
import { binary, entry, plan, model, probe, valid } from './environment'
import { asset, type Project, type Shot, type Target } from './types'
import { assess, stillPlan } from './assessment'
import { compose } from './prompts'

const sizes: Record<string, string[]> = {
  '9:16': ['288x512', '704x1248', '1088x1920'],
  '16:9': ['512x288', '1248x704', '1920x1088'],
  '4:3': ['512x384', '1024x768', '1440x1088'],
  '3:4': ['384x512', '768x1024', '1088x1440'],
  '1:1': ['416x416', '864x864', '1088x1088'],
}
export const grids = (sec: number) => 5 + 17 * Math.round((sec * 24 - 5) / 17)

export async function connect(timeout = 4000) {
  let sid = '',
    number = 0
  async function request(method: string, params: any, notification = false) {
    const res = await fetch('http://127.0.0.1:' + cfg.port + '/mcp', {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(sid ? { 'Mcp-Session-Id': sid } : {}),
      },
      signal: AbortSignal.timeout(method === 'tools/call' ? Math.max(timeout, 60000) : timeout),
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++number }) }),
    })
    if (!res.ok) throw Error('Tela MCP HTTP ' + res.status)
    sid = res.headers.get('mcp-session-id') || sid
    const body = await res.text()
    if (notification) return
    const raw =
      body.startsWith('event:') || body.startsWith('data:')
        ? body
            .split('\n')
            .find((l) => l.startsWith('data:'))!
            .slice(5)
        : body
    const r = JSON.parse(raw)
    if (r.error) throw Error(r.error.message)
    return r.result
  }
  await request('initialize', {
    protocolVersion: '2025-03-26',
    clientInfo: { name: 'shotweave', version: '0.2' },
    capabilities: {},
  })
  await request('notifications/initialized', {}, true)
  return async (name: string, args: any = {}) => {
    const res = await request('tools/call', { name: 'tela_' + name, arguments: args })
    const data = res.content[0].text
    if (res.isError) throw Error(data.slice(0, 550))
    return JSON.parse(data)
  }
}
export async function bridgeInfo() {
  try {
    const call = await connect(1800)
    const status = await call('status'),
      task = await call('task_status')
    const workflows = (await call('workflows')).workflows
    return {
      online: !!status.online,
      running: !!task.running,
      models: status.config?.models_dir,
      workflows: workflows.map((w: any) => ({ name: w.name, checkpoint: w.checkpoint })),
    }
  } catch (e) {
    return { online: false, running: false, workflows: [], error: String(e) }
  }
}
export function recipe(
  p: Project,
  s: Shot,
  image: boolean,
  quality: string,
  opts: { target?: Target; imageSeed?: number; imagePrompt?: string; expectedPrompt?: string } = {},
) {
  const selected = image || s.mode === 'reference' ? 'ref' : s.model === 'auto' ? cfg.profile : s.model
  const resolved = image ? 'image' : selected
  const target = opts.target || 'reference'
  const plan = image ? stillPlan(p, s, target) : null
  const inputs = (plan?.refs ?? s.refs).map((a) => asset(p, a)!)
  if (!image && s.mode === 'text') guard(!inputs.length, '已绑定素材，请切到多参考或首尾帧模式')
  if (!image && s.mode === 'reference') guard(inputs.length, '多参考模式需要绑定素材')
  if (!image && s.mode === 'frames')
    guard(
      inputs.length > 0 && inputs.length <= 2 && inputs.every((a) => a.kind === 'image'),
      '按先后顺序指定首帧和可选尾帧',
    )
  const { prompt: defaultPrompt, warn } = plan || compose(p, s)
  const prompt = image && opts.imagePrompt?.trim() ? opts.imagePrompt : defaultPrompt
  if (!image) {
    const { errors } = assess(p, s)
    guard(!errors.length, errors.join(' · '))
    guard(
      opts.expectedPrompt === undefined || opts.expectedPrompt === prompt,
      '提示词已变化，请核对最新原文后再生成',
    )
  }
  guard(!warn.some((w) => w.includes('手写提示词')), '请修正 H3 六段提示词和中文对白标记')
  guard(
    !warn.some((w) => w.includes('缺少具体')) ||
      (!image && s.prompt) ||
      (image && opts.imagePrompt?.trim() && prompt !== defaultPrompt),
    '缺少可执行的画面描述。请让接入的 AI 根据中文描述填写英文动作。',
  )
  const refs = inputs
    .filter((a) => !image || a.kind === 'image')
    .map((a) => ({ file: mediaPath(p, a.id), kind: a.kind }))
  const size = sizes[p.ratio][quality === 'draft' ? 0 : quality === 'large' ? 2 : 1]
  return {
    selected,
    resolved,
    prompt,
    refs,
    mode: s.mode,
    size,
    image,
    seconds: s.seconds,
    seed: image ? (opts.imageSeed ?? s.seed) : s.seed,
    target: image ? target : undefined,
    steps: s.steps,
    ratio: p.ratio,
  }
}
type Recipe = ReturnType<typeof recipe>
async function viaBridge(call: Awaited<ReturnType<typeof connect>>, w: string, r: Recipe, ctx: Run) {
  const refs: string[] = []
  for (const ref of r.refs) {
    ctx.signal.throwIfAborted()
    const placed = await call('upload_file', { path: ref.file })
    guard(placed.path, 'Tela 素材上传失败')
    refs.push(placed.path)
  }
  const args: any = {
    size: r.size,
    seconds: r.seconds,
    steps: r.steps,
    seed: r.seed,
    video_submode: r.mode === 'frames' ? 'fl2va' : r.mode === 'reference' ? 'multiref' : 'standard',
    audio_mode: 'generate',
    extra_args: '--qkv-chunk auto',
  }
  if (r.mode === 'frames') {
    args.first_frame = refs[0]
    if (refs[1]) args.last_frame = refs[1]
  }
  if (r.selected === 'fl' && r.steps === 8 && valid('turbo')) args.lora = path.basename(model('turbo'))
  ctx.signal.throwIfAborted()
  const b = await call('batch_submit', {
    jobs: [
      {
        label: 'ShotWeave · ' + Date.now(),
        workflow: w,
        kind: 'video',
        prompt: r.prompt,
        refs: r.mode === 'frames' ? [] : refs,
        overrides: args,
      },
    ],
    on_error: 'continue',
  })
  guard(b.batch_id, 'Tela 没有返回批次号')
  let job = '',
    failures = 0
  try {
    for (;;) {
      let state: any
      try {
        state = await call('batch_status', { batch_id: b.batch_id })
        failures = 0
      } catch (e) {
        if (++failures >= 3) throw Error('连接中断，请检查原批次 ' + b.batch_id + ' 后再重试')
        await wait(2400)
        continue
      }
      const item = state.items[0]
      job = item?.id
      ctx.signal.throwIfAborted()
      if (item?.status === 'done') {
        const files = await call('output_files', { kind: 'video', limit: 100 })
        const f = files.items.find((f: any) => f.name === item.result.name)
        guard(
          f && path.extname(f.absolute_path).toLowerCase() === '.mp4',
          '生成已完成，无法定位 ' + item.result.name,
        )
        return f.absolute_path as string
      }
      guard(
        ['running', 'pending', 'queued', 'waiting'].includes(item?.status),
        item?.error || 'Tela 作业已停止',
      )
      ctx.report(
        Math.max(0.04, Number(item.progress || 0) / 100),
        'Tela MCP · ' + b.batch_id + ' · ' + (item.progress_stage || '正在生成'),
      )
      await wait(2000, undefined, { signal: ctx.signal })
    }
  } finally {
    if (ctx.signal.aborted && job) await call('batch_cancel', { job_id: job }).catch(() => {})
  }
}
export async function generate(r: Recipe, work: string, ctx: Run) {
  const call = await connect(1600).catch(() => null)
  if (call) {
    const task = await call('task_status')
    guard(!task.running, 'Tela 正在运行其他任务，请完成后重试')
  }
  if (!r.image && cfg.engine !== 'cli' && call) {
    const flows = (await call('workflows')).workflows as any[]
    const w = flows.find((w) => w.kind === 'video' && w.checkpoint === path.basename(model(r.selected)))
    const remote = (await call('status')).config?.models_dir
    const same = remote && path.resolve(remote).toLowerCase() === path.resolve(cfg.models).toLowerCase()
    if (w && same) return viaBridge(call, w.name, r, ctx)
  }
  if (cfg.engine === 'mcp' && !r.image)
    throw Error('未找到对应的 Tela 视频预设或模型目录不一致，请启动桥接服务或选择自动模式')
  const exe = binary()
  guard(exe, '请在环境中心安装 Tela')
  const missing = plan(r.resolved).items.filter((x) => !x.ready && x.id !== 'turbo')
  guard(!missing.length, '模型缺失 · ' + missing.map((x) => x.name).join('、'))
  const dest = path.join(work, r.image ? 'frame.png' : 'video.mp4')
  const prompt = path.join(work, 'prompt.txt')
  fs.writeFileSync(prompt, r.prompt)
  const args = [
    'render',
    '--models',
    cfg.models,
    '--checkpoint',
    model(r.selected),
    '--prompt',
    '@' + prompt,
    '--size',
    r.size,
    '--frames',
    String(r.image ? 1 : grids(r.seconds)),
    '--seed',
    String(r.seed),
    '--steps',
    String(r.steps),
    '--cfg',
    '1',
    '--sampler',
    'euler',
    '--shift',
    '6/3',
    '--lora',
    'none',
    '--quant',
    'dit=' + ({ nv: 'nvfp4', int8: 'int8' }[r.selected] || 'w4a8'),
    '--quant',
    'vae-video-dec=int8',
    '--vram-budget',
    cfg.budget,
    '--qkv-chunk',
    'auto',
    '--preload-codecs',
    'off',
    '-o',
    dest,
  ]
  if (r.image) args.push('--image-vae', model('still'))
  else args.push('--audio', 'generate')
  if (!r.image && r.mode === 'frames') {
    const help = await probe(exe, ['--help'])
    if (help.includes('--first-frame')) {
      args.push('--first-frame', r.refs[0].file)
      if (r.refs[1]) args.push('--last-frame', r.refs[1].file)
    } else {
      args.push('--ref', r.refs[0].file + ':0.92mp')
      if (r.refs[1]) args.push('--last-ref', r.refs[1].file + ':0.92mp')
    }
  } else for (const ref of r.refs) args.push('--ref', ref.file + (ref.kind === 'image' ? ':0.92mp' : ''))
  if (!r.image && ['fl', 'nv'].includes(r.selected) && r.steps === 8 && valid('turbo'))
    args.push('--lora', path.basename(entry('turbo').file) + ':1.0:branch')
  fs.writeFileSync(path.join(work, 'command.json'), JSON.stringify(args, null, 2))
  ctx.report(0.06, '加载 H3 权重')
  await run(
    exe,
    args,
    ctx,
    (str) => {
      fs.appendFileSync(path.join(work, 'tela.log'), str)
      const m = str.match(/(\d+)\s*\/\s*(\d+)\s*(?:steps?|it\b)|step\s*(\d+)\s*\/\s*(\d+)/i)
      if (m) ctx.report(Math.min(0.95, 0.1 + 0.8 * (+(m[1] || m[3]) / +(m[2] || m[4]))), 'H3 采样中')
    },
    {
      ...process.env,
      PATH: path.dirname(cfg.ffmpeg) + path.delimiter + path.dirname(exe) + path.delimiter + process.env.PATH,
    },
    work,
  )
  guard(fs.existsSync(dest), '没有生成可用的媒体，检查 Tela 运行日志')
  return dest
}
