import path from 'node:path'
import { cfg, exec, guard, run, type Run } from './base'
import { inspect } from './media'
import type { ContinuityPlan, Seam } from './continuity'

type Extension = Extract<ContinuityPlan, { mode: 'extend' }>
const flags = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y']
const encode = [
  '-c:v',
  'libx264',
  '-preset',
  'fast',
  '-crf',
  '14',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  '-b:a',
  '192k',
  '-movflags',
  '+faststart',
]
const source = (p: Extension, file: string) => [
  '-ss',
  String(p.trimIn),
  '-t',
  String(p.sourceFrames / 24),
  '-i',
  file,
]
const layout = (size: string) => {
  const dims = size.replace('x', ':')
  return (
    'fps=24,scale=' +
    dims +
    ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' +
    dims +
    ':(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=0.2'
  )
}
function picture(start: number, count: number) {
  return 'trim=start_frame=' + start + ':end_frame=' + (start + count) + ',setpts=PTS-STARTPTS,format=yuv420p'
}
function sound(start: number, count: number) {
  return (
    'aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad,atrim=start_sample=' +
    start * 2000 +
    ':end_sample=' +
    (start + count) * 2000 +
    ',asetpts=PTS-STARTPTS'
  )
}
export async function captureHistory(plan: Extension, file: string, size: string, work: string, ctx: Run) {
  const info = await inspect(file)
  const start = plan.sourceFrames - plan.history
  const dest = path.join(work, 'history.mp4')
  const withAudio = plan.audio && info.sound
  ctx.report(0.045, '提取出点前 ' + plan.history + ' 帧' + (withAudio ? '与原声' : ''))
  await run(
    cfg.ffmpeg,
    [
      ...flags,
      ...source(plan, file),
      '-map',
      '0:v:0',
      '-vf',
      layout(size) + ',' + picture(start, plan.history),
      ...(withAudio ? ['-map', '0:a:0', '-af', sound(start, plan.history)] : ['-an']),
      ...encode,
      dest,
    ],
    ctx,
  )
  const history = await inspect(dest)
  guard(
    Math.round(history.duration * 24) === plan.history && (!withAudio || history.sound),
    '未提取到完整的续拍历史',
  )
  return withAudio
}

export async function finishTake(
  plan: ContinuityPlan,
  file: string,
  raw: string,
  size: string,
  work: string,
  ctx: Run,
) {
  const info = await inspect(raw)
  const skip = plan.mode === 'extend' ? plan.history : 0
  const prefix = plan.mode === 'extend' ? plan.prefix : 0
  const fresh = plan.outputFrames - prefix
  guard(
    Math.round(info.duration * 24) >= skip + fresh && info.width + 'x' + info.height === size,
    '引擎输出时长不足或画幅不符，请检查原始输出',
  )
  const dest = path.join(work, 'continuous.mp4')
  ctx.report(0.955, '按帧对齐画面与原声')
  const filters: string[] = []
  const args = [...flags, '-i', raw]
  function segment(index: number, start: number, count: number, hasAudio: boolean) {
    const pre = '[' + index
    filters.push(
      pre +
        ':v:0]' +
        (index ? layout(size) : 'fps=24,setsar=1') +
        ',' +
        picture(start, count) +
        '[v' +
        index +
        ']',
    )
    filters.push(
      (hasAudio ? pre + ':a:0]' : 'anullsrc=r=48000:cl=stereo,') + sound(start, count) + '[a' + index + ']',
    )
  }
  segment(0, skip, fresh, info.sound)
  if (plan.mode === 'extend' && prefix) {
    args.push(...source(plan, file))
    segment(1, 0, prefix, (await inspect(file)).sound)
    filters.push('[v1][a1][v0][a0]concat=n=2:v=1:a=1[v][a]')
  }
  const tag = prefix ? '' : '0'
  await run(
    cfg.ffmpeg,
    [
      ...args,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[v' + tag + ']',
      '-map',
      '[a' + tag + ']',
      ...encode,
      dest,
    ],
    ctx,
  )
  const result = await inspect(dest)
  guard(
    Math.round(result.duration * 24) === plan.outputFrames && result.sound,
    '续拍结果与计划帧数或音轨不符，未回填',
  )
  await checkSeams(dest, plan, ctx)
  return dest
}
export async function checkSeams(dest: string, plan: ContinuityPlan, ctx: Run) {
  ctx.report(0.965, '检查连续镜头的运动变化')
  try {
    const seams = await inspectSeams(dest, plan, ctx)
    ctx.video?.({ seams })
  } catch {
    ctx.signal.throwIfAborted()
    ctx.video?.({ seamCheckFailed: true })
  }
}

// Luma deltas locate frames worth watching. They cannot certify motion or dialogue continuity.
async function inspectSeams(file: string, p: ContinuityPlan, ctx: Run): Promise<Seam[]> {
  const join = p.mode === 'extend' ? p.prefix : 0
  const n = Math.min(p.outputFrames - join + Math.min(join, 12), 24 * 31)
  const previous = p.mode === 'extend' && p.source === 'previous'
  const offset = previous ? -12 : Math.max(0, join - 12)
  const pixels = 64 * 36
  const samples = async (src: string, at: number, count: number) =>
    (
      await exec(
        cfg.ffmpeg,
        [
          ...flags,
          '-ss',
          String(at / 24),
          '-i',
          src,
          '-frames:v',
          String(count),
          '-an',
          '-vf',
          'scale=64:36,format=gray',
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        {
          encoding: 'buffer',
          signal: ctx.signal,
          windowsHide: true,
          timeout: 30000,
          maxBuffer: count * pixels + 65536,
        },
      )
    ).stdout
  const fresh = await samples(file, Math.max(offset, 0), n)
  const data = previous
    ? Buffer.concat([await samples(path.join(path.dirname(file), 'history.mp4'), p.history - 12, 12), fresh])
    : fresh
  guard(data.length === (n + (previous ? 12 : 0)) * pixels, '运动检查缺帧')
  const diffs = [0]
  for (let i = pixels; i + pixels <= data.length; i += pixels) {
    let d = 0
    for (let j = i; j < i + pixels; j++) d += Math.abs(data[j] - data[j - pixels])
    diffs.push(d / pixels)
  }
  const seams: Seam[] = []
  for (let i = 1; i < diffs.length; i++) {
    const neighbors = diffs
      .slice(Math.max(1, i - 10), i)
      .concat(diffs.slice(i + 1, i + 11))
      .sort((a, b) => a - b)
    const delta = diffs[i],
      relative = delta / Math.max(1, neighbors[Math.floor(neighbors.length / 2)] ?? 1)
    const check = delta >= 5 && relative >= 3
    if (i + offset >= 0 && (check || (p.mode === 'extend' && i + offset === join)))
      seams.push({ frame: i + offset, delta: +delta.toFixed(2), relative: +relative.toFixed(2), check })
  }
  return seams.slice(0, 12)
}
