import type { Config, Project, Shot } from './types'
import { asset } from './types'
import type { Tuning } from './contracts'

export const presetNames = {
  auto: '按模式匹配',
  turbo: '快速 · Turbo 8 步',
  pika: '多参考 · Pika 6 步',
  base: '精细 · 基础 25 步',
  legacy: '旧版 · 自定义步数',
}
export const upscalers = {
  sr: 'Real-ESRGAN ×2',
  relay: 'RelayVSR ×2',
  seedvr: 'SeedVR2 3B ×2',
  refvsr: 'TaoMate 参考超分 ×2',
} as const
export type Upscaler = keyof typeof upscalers
export const grids = (sec: number) => 5 + 17 * Math.round((sec * 24 - 5) / 17)
export const cover = (frames: number) => 5 + 17 * Math.ceil((frames - 5) / 17)
export const framesFor = (s: Shot) =>
  s.motion?.frames ?? (s.tuning?.timing === 'cover' ? cover(s.seconds * 24) : grids(s.seconds))
export const secondsOf = (frame: number) => +(frame / 24).toFixed(2)
export const pikaKnots = '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0'

export function adapterFor(mode: Shot['mode'], selected: string, steps: number) {
  return mode === 'reference' && [6, 8].includes(steps)
    ? 'pika'
    : mode !== 'reference' && ['fl', 'nv'].includes(selected) && steps === 8
      ? 'turbo'
      : undefined
}
export function sampling(s: Shot, selected: string, engine?: Config['engine']) {
  const ref = s.mode === 'reference'
  const tuning: Tuning = s.tuning ?? {}
  const chosen = tuning.preset ?? 'auto'
  // Non-default step counts on imported projects are intentional.
  const preset =
    chosen !== 'auto'
      ? chosen
      : engine === 'mcp' || s.steps !== 8
        ? 'legacy'
        : ref
          ? 'pika'
          : selected === 'int8'
            ? 'base'
            : 'turbo'
  if (preset === 'pika' && !ref) throw Error('Pika 6 步需要多参考模式，请更换预设')
  if (preset === 'turbo' && (ref || selected === 'int8'))
    throw Error('Turbo 8 步适用于 INT4 或 NVFP4 的文生、首尾帧')
  const steps = preset === 'legacy' ? s.steps : preset === 'base' ? 25 : preset === 'pika' ? 6 : 8
  const adapter = adapterFor(s.mode, selected, steps)
  const pika = preset === 'pika'
  return {
    preset,
    steps,
    adapter,
    sampler: pika ? 'lcm' : 'euler',
    cfg: 1,
    shift: pika ? '12/3' : '6/3',
    knots: pika ? pikaKnots : undefined,
    decoder: tuning.decoder ?? 'int8',
  }
}

export function controlPlan(p: Project, s: Shot, frames: number, blocked: boolean) {
  const { control, pins = [], cues = [] } = s.tuning ?? {}
  if (blocked && (pins.length || control || cues.length))
    throw Error('连续生成或局部重绘请先移除本镜固定帧、动作点和结构控制')
  if ((pins.length || control) && s.mode !== 'reference') throw Error('固定帧和结构控制需要多参考模式')
  const pics = s.refs.filter((id) => asset(p, id)?.kind === 'image')
  const times = new Set<number>()
  const pinned = new Set<string>()
  const extras: string[] = []
  for (const pin of pins) {
    const item = asset(p, pin.image)
    if (!item || item.kind !== 'image' || item.archived || item.review === 'changes')
      throw Error('固定帧需要当前项目内可用的图片')
    if (s.binding?.last === pin.image && pin.frame !== frames - 1)
      throw Error('尾图不能同时用作中间帧。请移出尾图槽或固定在最后一帧')
    if (s.binding?.first === pin.image && pin.frame !== 0)
      throw Error('首图不能同时用作中间帧。请移出首图槽或固定在第 0 帧')
    if (pin.frame >= frames || times.has(pin.frame) || pinned.has(pin.image))
      throw Error('固定帧越界或重复，请每个时刻使用不同的图片')
    if (!pics.includes(pin.image)) extras.push(pin.image)
    pinned.add(pin.image)
    times.add(pin.frame)
  }
  if (s.refs.length + extras.length > 9) throw Error('连同固定帧最多使用 9 个参考素材')
  const slots = [...pics, ...extras]
  const csv = pins.length
    ? slots.map((id) => pins.find((k) => k.image === id)?.frame ?? 'none').join(',')
    : undefined
  if (control) {
    const a = asset(p, control.asset)
    if (!a || a.archived || a.review === 'changes' || !['image', 'video'].includes(a.kind))
      throw Error('请选择可用的骨架、深度或边缘引导素材')
    if (control.start >= control.end) throw Error('控制结束比例必须大于开始比例')
    if (control.extract) {
      if (a.kind !== 'video' || a.duration * 24 < frames - 0.5)
        throw Error('自动提取需足够长的原片，请检查帧数或缩短本镜')
      if (control.kind !== (control.extract === 'edges' ? 'canny' : 'pose'))
        throw Error('提取方式与结构控制类型不符')
    }
    if (s.refs.includes(a.id) || pinned.has(a.id)) throw Error('结构引导图或视频不能重复用作人物参考')
  }
  if (cues.some((b) => !b.english.trim() || /[<>\u3400-\u9fff|\r\n]/.test(b.english)))
    throw Error('请补齐英文动作点，中文对白填在分镜中')
  if (cues.some((b, i) => b.frame >= frames || (i > 0 && b.frame <= cues[i - 1].frame)))
    throw Error('动作点需按帧号递增且不能超过最后一帧')
  return { pins, extras, csv, control, cues: cues.map((b) => ({ ...b, seconds: secondsOf(b.frame) })) }
}

export function cueText(s: Shot) {
  return (
    s.tuning?.cues
      ?.filter((b) => b.english.trim())
      .map((b) => 'At ' + (b.frame / 24).toFixed(2) + 's, ' + b.english.trim().replace(/[.]+$/, '') + '.')
      .join(' ') ?? ''
  )
}
export function pinText(p: Project, s: Shot) {
  const pictures = s.refs.filter((id) => asset(p, id)?.kind === 'image')
  return (
    s.tuning?.pins
      ?.map((pin) => {
        if (!pictures.includes(pin.image)) pictures.push(pin.image)
        return (
          'At ' +
          (pin.frame / 24).toFixed(2) +
          's match the full composition of <Picture ' +
          (pictures.indexOf(pin.image) + 1) +
          '> and continue moving through it.'
        )
      })
      .join(' ') ?? ''
  )
}
