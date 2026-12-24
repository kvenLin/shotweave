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
  peakDbfs?: number
  rmsDbfs?: number
  quiet: { start: number; end: number }[]
  incomplete?: boolean
}

// Sample the decoded movie, not the planned frames. These are review locations, never approval scores.
export function sampleLuma(buffer: Buffer) {
  const stride = w * h
  const changes: { at: number; delta: number }[] = [],
    black: number[] = [],
    holds: number[] = []
  let run = 0
  for (let start = 0; start + stride <= buffer.length; start += stride) {
    let brightness = 0,
      delta = 0
    for (let i = start; i < start + stride; i++) {
      brightness += buffer[i]
      if (start) delta += Math.abs(buffer[i] - buffer[i - stride])
    }
    const at = round(start / stride / fps)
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

export async function scan(p: Project, s: Shot, a: Asset, signal?: AbortSignal): Promise<Screening> {
  const src = mediaPath(p, a.id)
  const meta = await inspect(src)
  const checked = Math.min(a.duration, 120)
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
      'fps=6,scale=64:36,format=gray',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 4 * 1024 ** 2, timeout: 40000, windowsHide: true, signal },
  )
  guard(stdout.length >= w * h, '无法解码视频')
  const brief: Screening = {
    seconds: a.duration,
    checked,
    sound: meta.sound,
    warnings: [],
    quiet: [],
    ...sampleLuma(stdout),
  }
  if (brief.black.length) brief.warnings.push('发现极暗画面，确认是否为转场')
  if (brief.holds.length) brief.warnings.push('画面连续约一秒变化很小，核实是否为有意停顿')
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
  const result = a.screening && !a.screening.incomplete ? a.screening : await scan(p, s, a)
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
        '原片抽帧依 times 排列。先听原声，再看脸与动作。用 inspect_frame 补查缺口，按 next 查余段。用 record_take_review 记录证据和唯一调整。不代审。',
    },
    images,
    audio,
  }
}
