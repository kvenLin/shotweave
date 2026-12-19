import type { z } from 'zod'
import type { tools } from './contracts'
import type { Shot } from './types'
import { findWipes, sourceAt, indexAt, type Wipe } from './action-timing'
export { sourceAt, indexAt } from './action-timing'

export type MotionInput = z.infer<typeof tools.prepare_motion.shape>
export type Box = NonNullable<MotionInput['focus']>
export type Person = MotionInput['people'][number] & {
  origin: 'cast' | 'reuse' | 'image' | 'crop' | 'missing'
}
export type Motion = Pick<
  MotionInput,
  'source' | 'start' | 'end' | 'wide' | 'focus' | 'beats' | 'foreground'
> & {
  wipes?: Wipe[]
  frames: number
  guide: string
  first: string
  last: string
  keyframes: number[]
  people: Person[]
  route: string
  anchors: boolean
  mode: 'reference' | 'frames'
}
export type Risk = {
  code: 'reverse' | 'hold' | 'timing' | 'appearance' | 'swap' | 'wide' | 'detail' | 'unbound' | 'wipe'
  frame: number
  sourceFrame: number
  reason: string
}
export type MotionCheck = {
  forward: number
  reverse: number
  frames: number
  flags: Risk[]
}
export function motionLinked(s: Shot) {
  const m = s.motion
  if (!m || s.mode !== m.mode || !s.binding) return false
  const b = s.binding
  if (m.anchors && (b.first !== m.first || b.last !== m.last)) return false
  if (s.mode === 'frames') return true
  return (
    s.refs.includes(m.guide) &&
    m.people.every((p, i) => p.role === s.roles?.[i] && (!p.portrait || s.refs.includes(p.portrait)))
  )
}
export const proxyWidth = 96,
  proxyHeight = 54,
  bytes = proxyWidth * proxyHeight * 3
type Frame = Uint8Array
const round = (n: number) => +n.toFixed(4)
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)
function distance(a: Frame, b: Frame) {
  let sum = 0
  for (let i = 0; i < a.length; i += 3)
    sum += Math.abs((a[i] - b[i]) * 0.299 + (a[i + 1] - b[i + 1]) * 0.587 + (a[i + 2] - b[i + 2]) * 0.114)
  return sum / (255 * proxyWidth * proxyHeight)
}
function histogram(a: Frame) {
  const bins = new Uint16Array(48)
  for (let i = 0; i < a.length; i++) bins[(i % 3) * 16 + (a[i] >> 4)]++
  return bins
}
function change(a: Uint16Array, b: Uint16Array) {
  let diff = 0
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i])
  return diff / (2 * bytes)
}
export const uniqueFrames = (v: number[]) => [...new Set(v)].sort((a, b) => a - b)
export function segment(frames: Frame[], start: number) {
  const len = frames.length
  const deltas = frames.map((f, i) => (i ? distance(f, frames[i - 1]) : 0))
  const peak = deltas.indexOf(Math.max(...deltas))
  const k = Math.min(5, len)
  const poses = Array.from({ length: k }, (_, i) => Math.round((i * (len - 1)) / Math.max(1, k - 1)))
  // Keep coverage of both endpoints. Replace an interior sample with the fastest beat.
  if (peak > 0 && peak < len - 1 && k === 5)
    poses[Math.max(1, Math.min(3, Math.round((4 * peak) / (len - 1))))] = peak
  const motion = avg(deltas.slice(1))
  return {
    start,
    end: start + len,
    keyframes: uniqueFrames(poses.map((i) => i + start)),
    motion: round(motion),
    peak: start + peak,
    dynamic: motion >= 0.018 || deltas[peak] >= 0.065,
  }
}
export function split(frames: Frame[], start: number, sensitivity = 1, wipes = findWipes(frames, start)) {
  const hist = frames.map(histogram)
  const scores = frames.map((f, i) =>
    i ? distance(f, frames[i - 1]) + 0.45 * change(hist[i], hist[i - 1]) : 0,
  )
  const cuts = [0]
  for (let i = 3; i <= frames.length - 3; i++) {
    // A short blackout has two strong edges. Offer one join inside it rather
    // than generating an empty shot between those edges.
    const wipe = wipes.find((w) => start + i >= w.start && start + i <= w.end)
    if (wipe) {
      if (start + i === wipe.split && i - cuts.at(-1)! >= 3) cuts.push(i)
      continue
    }
    const v = scores[i]
    const neighbors = scores.slice(Math.max(1, i - 5), i).concat(scores.slice(i + 1, i + 6))
    const median = neighbors.sort((a, b) => a - b)[Math.floor(neighbors.length / 2)]
    if (
      i - cuts.at(-1)! < 3 ||
      v * sensitivity < Math.max(0.15, median * 2.05 + 0.025) ||
      v < Math.max(scores[i - 1], scores[i + 1])
    )
      continue
    // A one-frame flash or pan often returns immediately to the previous scene.
    const sustained = distance(frames[i - 1], frames[i + 1]) + 0.45 * change(hist[i - 1], hist[i + 1])
    const prior = distance(frames[i - 2], frames[i]) + 0.45 * change(hist[i - 2], hist[i])
    if (Math.min(prior, sustained) > 0.55 * v) cuts.push(i)
  }
  return cuts.map((a, i) => segment(frames.slice(a, cuts[i + 1]), start + a))
}
export function routeFor(a: MotionInput, dynamic: boolean) {
  const multi = a.people.length > 1
  const mode =
    a.mode === 'auto'
      ? dynamic || a.people.length || a.wide || a.keyframes?.length || a.beats?.length || a.foreground
        ? 'reference'
        : 'frames'
      : a.mode
  const anchors = mode === 'frames' || (a.anchors ?? (multi || a.wide || dynamic || !!a.beats?.length))
  const route =
    mode === 'frames'
      ? '首尾帧，仅使用起落画面'
      : (a.wide ? '远景' : multi ? '多人' : dynamic ? '快速动作' : '动作') +
        ' · 多参考' +
        (anchors ? ' + 起落构图' : '')
  return { mode, anchors, route } as const
}
function sample(frame: Frame, b: Box) {
  let n = 0,
    detail = 0
  const mean = [0, 0, 0]
  for (
    let y = Math.floor(b.y * proxyHeight);
    y < Math.ceil((b.y + b.h) * proxyHeight) && y < proxyHeight;
    y++
  )
    for (
      let x = Math.floor(b.x * proxyWidth);
      x < Math.ceil((b.x + b.w) * proxyWidth) && x < proxyWidth;
      x++
    ) {
      const i = (y * proxyWidth + x) * 3
      for (let k = 0; k < 3; k++) mean[k] += frame[i + k]
      if (x > 0) detail += Math.abs(frame[i + 1] - frame[i - 2])
      n++
    }
  return { mean: mean.map((v) => v / n), detail: detail / n }
}
const diff = (a: number[], b: number[]) => avg(a.map((n, i) => Math.abs(n - b[i])))
// Layout and motion are evidence for human/agent inspection, never approval or face recognition.
export function diagnose(m: Motion, g: Frame[], v: Frame[]): MotionCheck {
  const n = g.length
  if (n < 3 || n !== v.length) throw Error('动作对照帧数不足或不匹配')
  const f = v.map((a, i) => distance(a, g[i])),
    r = v.map((a, i) => distance(a, g[n - 1 - i]))
  const ends = (a: number[]) => avg([...a.slice(0, 6), ...a.slice(-6)])
  const flags: Risk[] = []
  function flag(code: Risk['code'], frame: number, reason: string) {
    flags.push({ code, frame, sourceFrame: sourceAt(m, frame, n), reason })
  }
  if (avg(r) < 0.8 * avg(f) && ends(r) < 0.8 * ends(f)) flag('reverse', 0, '倒序比正序更接近，核对起落与方向')
  if (m.wipes?.length) {
    const scale = (n - 1) / (m.end - m.start - 1)
    const dips = findWipes(v, 0, Math.max(2, Math.ceil(13 * scale)))
    for (const w of m.wipes) {
      const expected = indexAt(m, w.split, n)
      const near = dips.find(
        (d) => d.end > expected - Math.ceil(2 * scale) && d.start <= expected + Math.ceil(2 * scale),
      )
      if (!near)
        flag('wipe', expected, '原片 ' + w.split + ' 帧附近的短暂全暗未对齐，核对遮挡、揭开与后半招是否抢拍')
    }
  }
  const span = (a: Frame[]) => a.slice(4).map((b, i) => distance(b, a[i]))
  const d = span(g),
    t = span(v)
  let last = -12
  for (let i = 0; i <= d.length - 8; i++) {
    const ref = avg(d.slice(i, i + 8)),
      take = avg(t.slice(i, i + 8))
    if (ref > 0.06 && take < ref * 0.32) {
      if (i - last >= 12) flag('hold', i, '引导有动作，候选约半秒内接近静止，检查漏招')
      last = i
    }
  }
  const peak = (a: number[]) => a.indexOf(Math.max(...a)) + 2
  if (n >= 16 && Math.max(...d) > 0.1 && Math.abs(peak(d) - peak(t)) > n * 0.3)
    flag('timing', peak(d), '运动峰值错开，检查发力、接触及反应时机')
  if (m.wide)
    flag(
      'wide',
      indexAt(m, m.keyframes[Math.floor(m.keyframes.length / 2)], n),
      '远景需放大复看肢体轮廓与遮挡',
    )
  for (const p of m.people) {
    if (!p.portrait) flag('unbound', 0, p.role + ' 缺少独立造型图')
    for (const mark of p.marks || []) {
      const i = indexAt(m, mark.frame, n)
      const ref = sample(g[i], mark),
        out = sample(v[i], mark)
      if (mark.h < 0.28 || mark.w < 0.08) {
        if (!m.wide) flag('wide', i, p.role + ' 占画面较小，身份需目视确认')
        if (ref.detail > 6 && out.detail < ref.detail * 0.45)
          flag('detail', i, p.role + ' 局部边缘明显减少，检查远人或错位')
        continue
      }
      const drift = diff(ref.mean, out.mean)
      if (drift < 48) continue
      const other = m.people.find(
        (q) =>
          q !== p &&
          q.marks?.some((b) => {
            if (b.frame !== mark.frame || b.w < 0.08 || b.h < 0.28) return false
            const alt = sample(g[i], b).mean
            return (
              diff(ref.mean, alt) > 55 &&
              diff(out.mean, alt) < drift * 0.55 &&
              diff(sample(v[i], b).mean, ref.mean) < drift * 0.55
            )
          }),
      )
      if (other && m.people.indexOf(other) < m.people.indexOf(p)) continue
      flag(
        other ? 'swap' : 'appearance',
        i,
        other
          ? p.role + ' 与 ' + other.role + ' 位置配色近似互换，复核角色归属'
          : p.role + ' 对应区域颜色偏移，检查位置、服装或遮挡',
      )
    }
  }
  return { forward: round(avg(f)), reverse: round(avg(r)), frames: n, flags }
}
