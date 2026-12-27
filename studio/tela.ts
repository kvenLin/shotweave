import path from 'node:path'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import type { Inference } from './contracts'
import { inferenceArgs, resolveInference } from './inference'
import { decodeLatents, latentPath, readHistory, tensorFile } from './latent'
import { setTimeout as wait } from 'node:timers/promises'
import { cfg, guard, mediaPath, run, type Run } from './base'
import { binary, telaEnv, entry, plan, model, probe, valid, hash } from './environment'
import { asset, type Project, type Shot } from './types'
import { assess } from './assessment'
import {
  grids,
  type Continuity,
  continuityArgs,
  effectiveShot,
  planContinuity,
  strategy,
  takePrompt,
} from './continuity'
import { captureHistory, finishTake } from './continuation'

import { defaultQuality, videoModel, videoSize, splitPlan, splitBlock, type VideoInfo } from './video'
import { inspect } from './media'
import { musicSpan, audioAsset, songFrames } from './music'
import { prepareMusicGuide } from './music-media'
import { version } from './lifecycle'
import { telaProgress } from './progress'
import { posePlan, type Pose } from './pose'
import { cleanPose, finishPose, poseFiles, preparePose, extractControl } from './pose-media'
import { controlPlan, framesFor, sampling, adapterFor } from './quality'
export function videoInfo(
  p: Project,
  s: Shot,
  quality?: string,
  requested?: Continuity,
  pose?: Pose,
  options?: Inference,
): VideoInfo {
  quality ??= pose ? 'standard' : defaultQuality(p, s)
  const modelInfo = videoModel(s.mode, s.model, cfg)
  const c = strategy(s, requested)
  if (pose) guard(!c && cfg.engine !== 'mcp', '姿态重绘请使用本机引擎，不能与续拍或长镜头合用')
  const sampler = sampling(s, modelInfo.selected, cfg.engine)
  const size = videoSize(p.ratio, quality)
  const split = splitPlan(s.tuning?.split, sampler.steps, size)
  const blocked = splitBlock(cfg.engine, !!c, !!pose)
  if (split) guard(!blocked, blocked)
  const continuity = c && planContinuity(p, { ...s, steps: sampler.steps }, c, options?.latent)
  const frames = continuity?.renderFrames ?? framesFor(s)
  const framePlan = controlPlan(p, s, frames, !!c || !!pose)
  const music = musicSpan(p, s)
  if (music?.guide) {
    const master = audioAsset(p, music.master)
    guard(master.review === 'approved', '请先人工确认用于引导的主音乐')
    guard(music.start < songFrames(master.duration), '本镜起点超出主音乐')
    guard(
      cfg.engine !== 'mcp' && !c && !pose && !options?.latent && !split,
      '音乐切片引导仅支持独立引擎常规单采。使用续拍、潜变量、重绘或桥接前请关闭引导',
    )
    guard(
      !s.dialogue.trim() && !s.refs.some((id) => asset(p, id)?.kind === 'audio'),
      '对白或音色参考镜头请关闭主音乐引导，避免替换对白音轨',
    )
  }
  const inference = resolveInference(options, cfg, continuity, !!split, !!framePlan.control, !!pose)
  if (continuity?.mode === 'extend' && continuity.latent) {
    const source = asset(p, continuity.take)?.generation
    guard(source?.size === size, '潜变量尺寸不一致，请沿用原片尺寸或改用视频续拍')
    latentPath(p.id, continuity.take)
  }
  guard(!framePlan.control || modelInfo.selected === 'ref_int8', '结构控制需要多参考 INT8，请先切换本镜精度')
  if (cfg.engine === 'mcp')
    guard(
      !framePlan.control &&
        !framePlan.csv &&
        sampler.preset === 'legacy' &&
        sampler.decoder === 'int8' &&
        s.tuning?.timing !== 'cover',
      '指定采样、固定帧和结构控制请使用独立引擎',
    )
  return {
    ...modelInfo,
    music,
    inference,
    revision: p.rev,
    sampling: sampler,
    split: split && { ...split, upscaler: path.basename(entry('selflift').file) },
    framePlan,
    frames,
    renderSeconds: frames / 24,
    pose: pose && posePlan(p, s, pose, videoSize(p.ratio, quality)),
    budget: cfg.budget,
    engine: cfg.engine,
    ...(cfg.engine === 'managed' && cfg.engineVersion
      ? { engineVersion: cfg.engineVersion, build: cfg.version }
      : {}),
    quality,
    size,
    checkpoint: path.basename(model(modelInfo.selected)),
    mode: s.mode,
    seed: s.seed,
    seconds: continuity ? continuity.outputFrames / 24 : s.seconds,
    continuity,
    steps: sampler.steps,
  }
}
export { grids }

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
      signal: AbortSignal.timeout(
        method === 'tools/call' ? (/_(?:status|workflows)$/.test(params.name) ? 6500 : 60000) : timeout,
      ),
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
    clientInfo: { name: 'shotweave', version },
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
export async function waitForBridge(ctx: Run) {
  if (cfg.engine !== 'mcp' && cfg.engine !== 'auto') return
  const call = await connect(1800).catch(() => null)
  if (!call) {
    guard(cfg.engine !== 'mcp', '无法核实 Tela 桥接任务，请检查桥接状态')
    return
  }
  while ((await call('task_status')).running) {
    ctx.report(0.02, '等待 Tela 完成当前任务')
    await wait(2000, undefined, { signal: ctx.signal })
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
      workflows: workflows.map((w: any) => ({
        name: w.name,
        checkpoint: w.checkpoint,
        budget: w.engine?.vram_budget,
        quant: w.engine?.quant_dit,
      })),
    }
  } catch (e) {
    return { online: false, running: false, workflows: [], error: String(e) }
  }
}
export function recipe(
  p: Project,
  original: Shot,
  quality: string | undefined,
  opts: {
    expectedPrompt?: string
    inference?: Inference
    continuity?: Continuity
    revision?: number
    pose?: Pose
    lockedRefs?: VideoInfo['references']
  } = {},
) {
  const c = strategy(original, opts.continuity)
  const s = effectiveShot(original, c)
  if (c) guard(cfg.engine !== 'mcp', '连续镜头请使用独立 Tela 引擎或本机 CLI')
  if (c?.mode === 'extend') guard(opts.revision === p.rev, '请先预览续拍并提交最新 revision')
  if (opts.pose)
    guard(
      opts.revision === p.rev && opts.expectedPrompt !== undefined,
      '重绘前请先预览并提交最新 revision 和原文',
    )
  const info = videoInfo(p, original, quality, c, opts.pose, opts.inference)
  if (info.music?.guide)
    guard(
      opts.revision === p.rev && opts.expectedPrompt !== undefined,
      '请先预览音乐入点并提交最新 revision 与 expectedPrompt',
    )
  if (info.inference)
    guard(
      opts.revision === p.rev && opts.expectedPrompt !== undefined,
      'Tela 进阶选项需提交最新 revision 和 expectedPrompt',
    )
  if (info.split) guard(valid('selflift'), '缺少双采权重，请先在环境中心安装 H3 三维潜空间放大（selflift）')
  const plan = info.continuity
  const inputs = [...s.refs, ...(info.framePlan?.extras ?? [])].map((a) => asset(p, a)!)
  guard(
    inputs.every((a) => a && !a.archived && a.review !== 'changes'),
    '参考素材已失效或退回，请更换',
  )
  if (s.mode === 'text') guard(!inputs.length, '已绑定素材，请切到多参考或首尾帧模式')
  if (s.mode === 'reference') guard(inputs.length, '多参考模式需要绑定素材')
  if (s.mode === 'frames')
    guard(
      inputs.length > 0 && inputs.length <= 2 && inputs.every((a) => a.kind === 'image'),
      '按先后顺序指定首帧和可选尾帧',
    )
  const { prompt, warn } = takePrompt(p, original, c, plan)
  const { errors } = assess(p, s)
  guard(!errors.length, errors.join(' · '))
  guard(
    opts.expectedPrompt === undefined || opts.expectedPrompt === prompt,
    '提示词已变化，请核对最新原文后再生成',
  )
  guard(!warn.some((w) => w.includes('手写提示词')), '请修正 H3 提示词格式和中文对白标记')
  guard(
    !warn.some((w) => w.includes('缺少具体')) || s.prompt,
    '缺少可执行的画面描述。请让接入的 AI 根据中文描述填写英文动作。',
  )
  const refs = inputs.map((a) => ({ file: mediaPath(p, a.id), kind: a.kind, asset: a.id }))
  guard(!c || prompt.split('||').every((part) => part.trim()), '请补齐每个窗口的动作')
  return {
    ...info,
    lockedRefs: opts.lockedRefs,
    musicFile: info.music?.guide ? mediaPath(p, info.music.master) : undefined,
    controlFile: info.framePlan?.control && mediaPath(p, info.framePlan.control.asset),
    prompt,
    refs,
    ratio: p.ratio,
    requested: c,
    shotSeconds: original.seconds,
    take: plan?.mode === 'extend' ? plan.take : info.pose?.take,
    poseInput: info.pose && poseFiles(p, info.pose),
    poseRequested: opts.pose,
    historyFile: plan?.mode === 'extend' ? mediaPath(p, plan.take) : '',
    origin:
      plan?.mode === 'extend' && plan.latent
        ? { project: p.id, data: asset(p, plan.take)?.generation?.latent }
        : undefined,
  }
}
type Recipe = ReturnType<typeof recipe>
async function viaBridge(
  call: Awaited<ReturnType<typeof connect>>,
  w: { name: string; engine: Record<string, unknown>; loras?: { path: string }[] },
  r: Recipe,
  ctx: Run,
) {
  ctx.video?.({ route: 'mcp', workflow: w.name, lora: w.loras?.map((l) => path.basename(l.path)).join(', ') })
  ctx.report(0.03, '准备 Tela MCP 参考素材')
  const refs: string[] = []
  for (const ref of r.refs) {
    ctx.signal.throwIfAborted()
    const placed = await call('upload_file', { path: ref.file })
    guard(placed.path, 'Tela 素材上传失败')
    refs.push(placed.path)
  }
  const args: any = {
    engine: { ...w.engine, quant_dit: r.quant, vram_budget: r.budget },
    checkpoint: r.checkpoint,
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
        workflow: w.name,
        kind: 'video',
        prompt: r.prompt,
        refs: r.mode === 'frames' ? [] : refs,
        overrides: args,
      },
    ],
    on_error: 'continue',
  })
  guard(b.batch_id, 'Tela 没有返回批次号')
  ctx.video?.({ batch: b.batch_id })
  let job = b.items?.[0]?.id ?? '',
    failures = 0
  try {
    for (;;) {
      let state: any
      try {
        state = await call('batch_status', { batch_id: b.batch_id })
        failures = 0
      } catch (e) {
        if (++failures >= 3) throw Error('连接中断，请检查原批次 ' + b.batch_id + ' 后再重试')
        await wait(2400, undefined, { signal: ctx.signal })
        continue
      }
      const item = state.items?.[0]
      job = item?.id || job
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
      await wait(900, undefined, { signal: ctx.signal })
    }
  } finally {
    if (ctx.signal.aborted) {
      if (!job) job = (await call('batch_status', { batch_id: b.batch_id }).catch(() => null))?.items?.[0]?.id
      if (job) await call('batch_cancel', { job_id: job }).catch(() => {})
    }
  }
}
export async function generate(r: Recipe, work: string, ctx: Run) {
  try {
    return await renderVideo(r, work, ctx)
  } finally {
    if (r.pose) cleanPose(work)
  }
}
async function renderVideo(r: Recipe, work: string, ctx: Run) {
  ctx.report(0.02, '核对权重和显存预算')
  const references: NonNullable<VideoInfo['references']> = []
  for (const ref of r.refs)
    if (ref.asset)
      references.push({ role: 'reference', asset: ref.asset, sha256: await hash(ref.file, ctx.signal) })
  if (r.controlFile && r.framePlan?.control)
    references.push({
      role: 'control',
      asset: r.framePlan.control.asset,
      sha256: await hash(r.controlFile, ctx.signal),
    })
  if (r.historyFile && r.take) {
    const sha256 = await hash(r.historyFile, ctx.signal)
    references.push({ role: 'history', asset: r.take, sha256 })
    if (r.origin) await readHistory(r.origin.project, r.take, r.origin.data, sha256, work, ctx)
  }
  if (r.musicFile && r.music)
    references.push({ role: 'music', asset: r.music.master, sha256: await hash(r.musicFile, ctx.signal) })
  if (r.lockedRefs)
    guard(JSON.stringify(r.lockedRefs) === JSON.stringify(references), '原片参考文件内容已改变，停止补拍')
  ctx.video?.({ references })
  const local =
    r.musicFile ||
    r.inference ||
    r.split ||
    r.framePlan?.control ||
    r.framePlan?.csv ||
    r.sampling?.decoder === 'fp16' ||
    r.sampling?.knots ||
    r.sampling?.preset === 'base' ||
    (r.frames && r.frames !== grids(r.seconds))
  const call =
    !local && !r.continuity && !r.pose && (r.engine === 'auto' || r.engine === 'mcp')
      ? await connect(1600).catch(() => null)
      : null
  let reason = r.pose ? '姿态重绘使用本机引擎' : r.continuity ? '连续镜头使用本机引擎' : 'Tela MCP 未连接'
  if (local && !r.continuity && !r.pose) reason = '按本镜质量及帧控制参数使用本机引擎'
  if (call) {
    while ((await call('task_status')).running) {
      ctx.report(0.02, '等待 Tela 释放当前任务')
      await wait(2000, undefined, { signal: ctx.signal })
    }
  }
  if (call) {
    const flows = (await call('workflows')).workflows as any[]
    const remote = (await call('status')).config?.models_dir
    const same = remote && path.resolve(remote).toLowerCase() === path.resolve(cfg.models).toLowerCase()
    const matching = flows.filter((w) => w.kind === 'video' && w.checkpoint === r.checkpoint)
    // Tela Studio can replace engine overrides with the saved workflow at execution.
    const w = matching.find(
      (w) => w.engine?.vram_budget?.toLowerCase() === r.budget && w.engine.quant_dit === r.quant,
    )
    if (same && w) return viaBridge(call, w, r, ctx)
    reason = !same
      ? '模型目录不一致'
      : !matching.length
        ? '没有匹配的权重预设'
        : '预设量化或显存预算不匹配（需要 ' + r.quant + ' / ' + r.budget + '）'
  }
  if (r.engine === 'mcp') throw Error('Tela MCP · ' + reason + '，请调整预设或选择自动模式')
  ctx.video?.({
    route: 'cli',
    routeReason: r.engine === 'auto' ? reason : undefined,
    ...(r.engine === 'managed' ? { engineVersion: cfg.engineVersion, build: cfg.version } : {}),
  })
  const exe = binary()
  guard(exe, '请在环境中心安装或修复镜织独立引擎。模型和项目会保留。')
  if (r.inference) {
    guard(
      cfg.engine === 'managed' && r.engineVersion === cfg.engineVersion && r.build === cfg.version,
      '独立引擎已更换，请重新预览',
    )
    const help = await probe(exe, ['--help'])
    guard(
      (!r.inference.latent || help.includes('tela decode')) &&
        (!r.inference.prefixNoise || help.includes('--prefix-noise-aug')) &&
        (r.inference.spectral === 'off' || help.includes('--spectral')),
      '当前引擎没有所选功能，请核对 Tela 版本',
    )
  }
  const missing = plan(r.selected).items.filter((x) => !x.ready && !['turbo', 'pika'].includes(x.id))
  guard(!missing.length, '模型缺失 · ' + missing.map((x) => x.name).join('、'))
  if (r.quant === 'nvfp4') {
    const cap = await probe('nvidia-smi', ['--query-gpu=compute_cap', '--format=csv,noheader'])
    if (cap && Number(cap.split('\n')[0]) < 10) throw Error('当前显卡不支持 NVFP4，请选择 INT4 或 INT8')
  }
  const dest = path.join(work, 'video.mp4')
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
    r.split?.firstSize ?? r.size,
    '--frames',
    String(r.frames ?? r.continuity?.renderFrames ?? grids(r.seconds)),
    '--seed',
    String(r.seed),
    ...(r.sampling?.knots ? ['--knots', r.sampling.knots] : ['--steps', String(r.steps)]),
    '--cfg',
    '1',
    '--sampler',
    r.sampling?.sampler ?? 'euler',
    '--shift',
    r.sampling?.shift ?? '6/3',
    '--lora',
    'none',
    '--quant',
    'dit=' + r.quant,
    '--quant',
    'vae-video-dec=' + (r.sampling?.decoder ?? 'int8'),
    '--vram-budget',
    r.budget,
    '--preview',
    'on',
    '--qkv-chunk',
    'auto',
    '--preload-codecs',
    'off',
    ...inferenceArgs(r.inference),
    '-o',
    r.inference?.latent ? tensorFile(work, false) : dest,
  ]
  if (r.musicFile && r.music?.guide) {
    const help = await probe(exe, ['--help'])
    guard(help.includes('--audio forced|generate|none|<path>'), '当前 Tela 不支持外部音轨，请关闭音乐引导')
    await prepareMusicGuide(r.musicFile, r.music.start, r.frames!, work, ctx)
    args.push('--audio', 'guide.wav')
  } else args.push('--audio', 'generate')
  if (r.split) {
    guard(valid('selflift'), '请先在环境中心安装双采权重（selflift）')
    const help = await probe(exe, ['--help'])
    guard(
      help.includes('--latent-upscaler') && help.includes('<S1>+<S2>'),
      '当前引擎不支持双采，请在环境中心更新 Tela',
    )
    args.push('--latent-upscaler', r.split.upscaler + ':' + r.split.mode + ':size=' + r.size)
  }
  if (r.sampling?.decoder === 'fp16') guard(valid('enc'), '请先在环境中心安装 FP16 视频解码权重')
  if (r.framePlan?.csv) args.push('--pins', r.framePlan.csv)
  const control = r.framePlan?.control
  if (control) {
    guard(r.controlFile && valid('control'), '请先在环境中心安装 H3 结构控制权重并检查引导素材')
    const input = control.extract
      ? await extractControl(
          r.controlFile,
          control.extract,
          r.split?.firstSize ?? r.size,
          r.frames!,
          work,
          ctx,
        )
      : r.controlFile
    args.push(
      '--controlnet',
      [path.basename(model('control')), control.strength, control.start, control.end].join(':'),
      '--control',
      input,
    )
  }
  if (r.pose && r.poseInput) {
    const help = await probe(exe, ['--help'])
    guard(
      ['--canvas', '--mask', '--diff-diffusion'].every((k) => help.includes(k)),
      '当前引擎不支持遮罩重绘，请检查版本',
    )
    args.push(...(await preparePose(r.pose, r.poseInput, r.size, work, ctx)))
  }
  if (r.continuity) {
    const help = await probe(exe, ['--help'])
    const extend = r.continuity.mode === 'extend'
    guard(!extend || help.includes('--extend'), '本机引擎不支持多帧续拍，请在环境中心检查更新')
    guard(
      !r.continuity.window || help.includes('--window-blend'),
      '本机引擎不支持窗口融合，请在环境中心检查更新',
    )
    const sound =
      r.continuity.mode === 'extend' &&
      (r.continuity.latent || (await captureHistory(r.continuity, r.historyFile, r.size, work, ctx)))
    if (extend) ctx.video?.({ historyAudio: sound })
    args.push(...continuityArgs(r.continuity, r.steps, sound))
  }
  if (r.mode === 'frames' && r.continuity?.mode !== 'extend') {
    const help = await probe(exe, ['--help'])
    if (help.includes('--first-frame')) {
      args.push('--first-frame', r.refs[0].file)
      if (r.refs[1]) args.push('--last-frame', r.refs[1].file)
    } else {
      args.push('--ref', r.refs[0].file + ':0.92mp')
      if (r.refs[1]) args.push('--last-ref', r.refs[1].file + ':0.92mp')
    }
  } else {
    const suffix =
      r.refs.length >= 4 || r.refs.filter((ref) => ref.kind === 'image').length >= 3 ? ':0.5mp' : ':0.92mp'
    for (const ref of r.refs) args.push('--ref', ref.file + (ref.kind === 'image' ? suffix : ''))
  }
  const lora = adapterFor(r.mode, r.selected, r.steps)
  if (lora && r.sampling && r.sampling.preset !== 'legacy')
    guard(valid(lora), '缺少 ' + lora + ' 加速权重，请在环境中心补齐或改用基础档')
  if (lora && valid(lora)) {
    const file = path.basename(entry(lora).file)
    ctx.video?.({ lora: file })
    args.push('--lora', file + ':1.0:branch')
  }
  fs.writeFileSync(path.join(work, 'command.json'), JSON.stringify(args, null, 2))
  ctx.report(0.06, '加载 H3 权重')
  const progress = telaProgress(
    ctx,
    r.steps,
    (str) => fs.appendFileSync(path.join(work, 'tela.log'), str),
    !!r.pose,
    r.split,
  )
  const input = createHash('sha256')
    .update(
      JSON.stringify([
        r.prompt,
        r.mode,
        r.seed,
        r.size,
        r.frames,
        r.budget,
        r.framePlan,
        r.pose,
        r.continuity,
        references.map((v) => [v.role, v.sha256]),
        r.origin?.data?.sha256,
        ...(r.music?.guide ? [r.music.start] : []),
      ]),
    )
    .digest('hex')
  const start = Date.now()
  await run(exe, args, ctx, progress, telaEnv(exe), work)
  progress('\n')
  const renderMs = Date.now() - start
  const timings = r.inference?.latent ? await decodeLatents(exe, work, dest, r, ctx, progress) : undefined
  ctx.video?.({ performance: { input, renderMs, ...timings } })
  guard(fs.existsSync(dest), '没有生成可用的媒体，检查 Tela 运行日志')
  if (r.split) {
    const out = await inspect(dest)
    guard(
      out.width + 'x' + out.height === r.size && out.frames === r.frames && out.sound,
      '双采输出尺寸、帧数或音轨异常，请检查当前引擎与运行日志',
    )
  }
  if (r.pose && r.poseInput) return finishPose(r.pose, r.poseInput, r.size, work, dest, ctx)
  return r.continuity && !r.inference?.latent
    ? finishTake(r.continuity, r.historyFile, dest, r.size, work, ctx)
    : dest
}
