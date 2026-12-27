import { cfg, exec, guard, mediaPath } from './base'
import { asset, type Asset, type Shot, type Project } from './types'
import { inspect, listen, still } from './media'
import { levels } from './levels'
import { coaching, retakeDraft, takeDialogue } from './practice'

const w = 64,
  h = 36,
  fps = 6
const round = (n: number) => Math.round(n * 100) / 100
export type Screening = {
  seconds: number
  checked: number
  sound: boolean
  warnings: string[]
  peaks: number[]
  black: number[]
  holds: number[]
  cadence?: { period: number; count: number; frames: number[] } | null
  peakDbfs?: number
  rmsDbfs?: number
  quiet: { start: number; end: number }[]
  incomplete?: boolean
}

// Sample the decoded movie, not the planned frames. These are review locations, never approval scores.
export function sampleLuma(buffer: Buffer, step: 1 | 4 = 1) {
  const stride = w * h,
    interval = stride * step
  const changes: { at: number; delta: number }[] = [],
    black: number[] = [],
    holds: number[] = []
  let run = 0
  for (let start = 0; start + stride <= buffer.length; start += interval) {
    let brightness = 0,
      delta = 0
    for (let i = start; i < start + stride; i++) {
      brightness += buffer[i]
      if (start) delta += Math.abs(buffer[i] - buffer[i - interval])
    }
    const at = round(start / interval / fps)
    if (brightness / stride < 5 && black.length < 8) black.push(at)
    if (start) {
      if (delta / stride >= 0.25) changes.push({ at, delta: delta / stride })
      run = delta / stride < 0.25 ? run + 1 : 0
      if (run === fps && holds.length < 8) holds.push(round(at - 1))
    }
  }
  return {
    black,
    holds,
    peaks: changes
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 3)
      .map((v) => v.at),
  }
}

// A repeated low-change frame is only a review cue when bracketed by
// movement. Ignore intentional isolated hits, quiet holds and hard cuts.
export function sampleCadence(buffer: Buffer) {
  const stride = w * h
  const changes = [0]
  for (let i = stride; i + stride <= buffer.length; i += stride) {
    let total = 0
    for (let k = i; k < i + stride; k++) total += Math.max(0, Math.abs(buffer[k] - buffer[k - stride]) - 6)
    changes.push(total / stride)
  }
  const matches: number[] = []
  for (let f = 2; f + 1 < changes.length; f++) {
    const low = Math.min(changes[f - 1], changes[f + 1])
    if (low > 0.15 && Math.max(changes[f - 1], changes[f + 1]) < 18 && changes[f] < low * 0.065)
      matches.push(f)
  }
  const runs = matches.filter((f, i) => matches[i - 1] === f - 4 || matches[i + 1] === f + 4)
  if (runs.length < 5 || runs.length < matches.length * 0.7) return null
  const phase = [0, 1, 2, 3]
    .map((k) => runs.filter((f) => f % 4 === k))
    .sort((a, b) => b.length - a.length)[0]
  if (phase.length < 5 || phase.length < runs.length * 0.8) return null
  const frames = phase
    .sort((a, b) => changes[b - 1] - changes[a - 1])
    .slice(0, 3)
    .sort((a, b) => a - b)
  return { period: 4, count: phase.length, frames }
}

export async function scan(p: Project, s: Shot, a: Asset, signal?: AbortSignal): Promise<Screening> {
  const src = mediaPath(p, a.id)
  const meta = await inspect(src)
  const checked = Math.min(a.duration, 120)
  // Never resample before checking for repeated frames. Converting from
  // another rate can itself produce regular duplicates.
  const native24 = [meta.fps, meta.nominalFps].every((v) => {
    const [num, den] = String(v).split('/').map(Number)
    return den > 0 && num === 24 * den
  })
  const { stdout } = await exec(
    cfg.ffmpeg,
    [
      '-v',
      'error',
      '-i',
      src,
      '-an',
      '-t',
      String(checked),
      '-vf',
      native24 ? 'scale=64:36:flags=area,format=gray' : 'fps=6,scale=64:36,format=gray',
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 8 * 1024 ** 2, timeout: 40000, windowsHide: true, signal },
  )
  guard(stdout.length >= w * h, '无法解码视频')
  const brief: Screening = {
    seconds: a.duration,
    checked,
    sound: meta.sound,
    warnings: [],
    quiet: [],
    ...sampleLuma(stdout, native24 ? 4 : 1),
    cadence: native24 ? sampleCadence(stdout) : null,
  }
  if (brief.black.length) brief.warnings.push('发现极暗画面，确认是否为转场')
  if (brief.holds.length) brief.warnings.push('画面连续约一秒变化很小，核实是否为有意停顿')
  if (brief.cadence) brief.warnings.push('运动中多次每隔 4 帧出现相邻画面近似，建议原速复看节奏')
  if (a.duration > checked) brief.warnings.push('自动分析仅覆盖前 120 秒')
  if (!meta.sound && s.dialogue.trim()) brief.warnings.push('对白镜头缺少音轨')
  if (meta.sound) {
    const power: number[] = []
    for (let at = 0; at < checked - 0.02; at += 10) {
      signal?.throwIfAborted()
      const read = levels((await listen(p, a.id, at, Math.min(10, checked - at))).data, at)
      brief.peakDbfs = Math.max(brief.peakDbfs ?? -96, read.peakDbfs)
      brief.quiet.push(...read.quiet)
      power.push(10 ** (read.rmsDbfs / 10) * (read.end - read.start))
    }
    brief.rmsDbfs = round(10 * Math.log10(Math.max(1e-10, power.reduce((a, b) => a + b, 0) / checked)))
    if (s.dialogue.trim() && brief.rmsDbfs < -48) brief.warnings.push('对白镜头整体电平偏低，试听原声')
    if ((brief.peakDbfs ?? -96) > -0.2) brief.warnings.push('峰值接近满幅，检查失真')
  }
  return brief
}
export async function screen(p: Project, s: Shot, take: string, start = 0, library?: Project['playbook']) {
  const a = asset(p, take)
  guard(a?.kind === 'video' && !a.archived && s.takes.includes(take), '请指定本镜未归档的候选')
  guard(start < a.duration, '复看起点越界')
  const end = Math.min(a.duration, start + 10)
  const result =
    a.screening && !a.screening.incomplete && a.screening.cadence !== undefined
      ? a.screening
      : await scan(p, s, a)
  const boundary = result.quiet
    .flatMap((x) => [x.start, x.end])
    .filter((t) => t > start + 0.08 && t < end - 0.08)
  const special = [
    s.takeReviews?.[take]?.lesson?.at,
    ...(s.acting?.beats ?? []).map((b) => b.at),
    result.peaks[0],
    boundary[0],
    ...result.peaks.slice(1),
  ].filter((t): t is number => t != null && t >= start && t < end)
  const times = [
    ...new Set(
      [...Array.from({ length: 6 }, (_, i) => start + (i * (end - start)) / 5), ...special.slice(0, 3)].map(
        (t) => Math.max(start, Math.min(Math.max(0, end - 1 / 24), round(t))),
      ),
    ),
  ].sort((a, b) => a - b)
  const images = []
  for (const time of times) images.push((await still(p, take, time)).data)
  const audio = result.sound ? (await listen(p, take, start, end - start)).data : undefined
  return {
    report: {
      revision: p.rev,
      shot: s.id,
      take,
      title: s.title,
      dialogue: s.dialogue,
      takeDialogue: takeDialogue(s, a.recipe),
      recipe: a.recipe,
      times,
      start,
      end,
      next: end < a.duration - 0.01 ? end : undefined,
      screening: result,
      coach: coaching(p, s, library),
      review: s.takeReviews?.[take],
      draft: retakeDraft(p, s, take),
      instructions:
        '原片抽帧依 times 排列。先听原声，再看脸与动作。按 next 查余段。动作、口型或卡顿用 inspect_video 传 take 和起止秒数，省略 fps 连看原生帧，无需引导。单帧用 inspect_frame。用 record_take_review 记录证据和唯一调整。不代审。',
    },
    images,
    audio,
  }
}
