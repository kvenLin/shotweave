import type { z } from 'zod'
import type { tools } from './contracts'
import { asset, cutInfo, type Project, type Shot } from './types'
import { compose } from './prompts'

export type Continuity = NonNullable<z.infer<typeof tools.generate_shot.shape>['continuity']>
export type Seam = { frame: number; delta: number; relative: number; check: boolean }
export type ContinuityPlan = ReturnType<typeof planContinuity>
import { cover } from './quality'
export { grids } from './quality'
export const strategy = (s: Shot, requested?: Continuity): Continuity | undefined =>
  requested ?? (s.seconds > 15 ? { mode: 'long' } : undefined)

function windows(renderFrames: number, steps: number, options: Extract<Continuity, { mode: 'long' }>) {
  const frames = options.windowFrames ?? 90
  const overlap = options.overlap ?? 22
  if (frames - overlap < 34) throw Error('窗口至少比重叠区多 34 帧，请减少重叠或增大窗口')
  const blend = options.blend ?? (steps > 1 ? 'warmup' : 'pin')
  if (steps < 2 && blend === 'warmup') throw Error('预热融合至少需要两步采样')
  const count = Math.max(1, 1 + Math.ceil((renderFrames - frames) / (frames - overlap)))
  return {
    frames,
    overlap,
    estimated: count,
    blend: blend === 'warmup' ? 'warmup:' + Math.min(4, Math.floor(steps / 2)) + ':5' : blend,
  }
}
export function planContinuity(p: Project, s: Shot, c: Continuity, latent = false) {
  if (c.mode === 'long') {
    const outputFrames = Math.round(s.seconds * 24)
    const renderFrames = cover(outputFrames)
    return { mode: c.mode, renderFrames, outputFrames, window: windows(renderFrames, s.steps, c) }
  }
  const origin = c.source === 'current' ? s : p.shots[p.shots.findIndex((v) => v.id === s.id) - 1]
  const cut = origin && cutInfo(origin)
  const item = cut && asset(p, cut.take)
  if (
    !cut ||
    item?.kind !== 'video' ||
    item.archived ||
    !origin.takes.includes(cut.take) ||
    item.review === 'changes'
  )
    throw Error('请先为' + (c.source === 'previous' ? '上一镜' : '本镜') + '选择可用的视频版本，再从出点续拍')
  const history = c.historyFrames ?? 39
  if (cut.frames < history || cut.trimOut > item.duration + 0.002 || cut.trimIn < 0)
    throw Error('来源选段不足 ' + history + ' 帧或剪点越界，请调整剪点或缩短参考')
  if (history === 22 && c.audio) throw Error('带原声续拍请选择 39 或 90 帧历史')
  const requested = Math.round(c.seconds * 24)
  const renderFrames = cover(history + requested)
  const added = latent ? renderFrames - history : requested
  if (latent) {
    const data = item.generation?.latent
    if (c.source !== 'current' || !data)
      throw Error('潜变量续拍需要本镜已保留潜变量的版本。旧片或前镜请用视频续拍')
    if (cut.trimIn !== 0 || cut.frames !== data.frames || Math.abs(cut.trimOut * 24 - data.frames) > 0.01)
      throw Error('潜变量续拍需完整选片，请重置剪点或用视频续拍')
    if (history === 22 || c.audio === false) throw Error('音画潜变量续拍请沿用原声，选 39 或 90 帧')
  }
  const prefix = c.source === 'current' ? cut.frames : 0
  return {
    mode: c.mode,
    source: c.source,
    shot: origin.id,
    take: cut.take,
    trimIn: cut.trimIn,
    trimOut: cut.trimOut,
    sourceFrames: cut.frames,
    history,
    audio: c.audio ?? history !== 22,
    prefix,
    added,
    ...(latent ? { requestedFrames: requested, latent: true } : {}),
    outputFrames: prefix + added,
    renderFrames,
    window:
      renderFrames > 124
        ? windows(renderFrames, s.steps, { mode: 'long', windowFrames: history === 90 ? 124 : 90 })
        : undefined,
  }
}
export function continuityArgs(plan: ContinuityPlan, steps: number, sound: boolean) {
  const args: string[] = []
  if (plan.mode === 'extend')
    args.push(
      '--extend',
      plan.latent
        ? 'history.safetensors:' + plan.history + ':tail'
        : 'history.mp4:' + plan.history + (plan.audio && sound ? '' : ':no-audio'),
    )
  const w = plan.window
  if (w && w.estimated > 1) {
    args.push(
      '--window-frames',
      String(w.frames),
      '--window-overlap',
      String(w.overlap),
      '--window-blend',
      w.blend,
      '--window-rope',
      'local',
    )
    if (steps <= 4) args.push('--spark-reblock-reuse', 'off')
  }
  return args
}

// A continuation owns frame zero. Never send an old FL2VA first/last frame on top of its mask.
export function effectiveShot(s: Shot, c?: Continuity): Shot {
  if (c?.mode !== 'extend') return s
  return {
    ...s,
    seconds: c.seconds,
    motion: undefined,
    acting: undefined,
    prompt: c.prompt ?? s.prompt,
    ...(s.mode === 'frames' ? { mode: 'text' as const, binding: undefined, refs: [] } : {}),
  }
}
export function takePrompt(p: Project, s: Shot, c?: Continuity, plan?: ContinuityPlan) {
  const effective = effectiveShot(s, c)
  const result = compose(
    p,
    effective,
    plan?.mode === 'extend' ? plan.renderFrames - plan.history : plan?.renderFrames,
  )
  if (plan && result.prompt.includes('||')) {
    const count = plan.window?.estimated ?? 1
    const beats = result.prompt.split('||').length
    if (beats !== count)
      result.warn.push(
        '原文含 ' +
          beats +
          ' 个动作阶段，预计 ' +
          count +
          ' 个窗口。' +
          (beats < count ? '末段可能重复，请避免重复已完成的动作。' : '末段可能不会执行，请核对动作和对白。'),
      )
  }
  if (c?.mode === 'extend') {
    if (s.mode === 'frames') result.warn.push('续拍只使用剪点前的动态参考，不重复发送原首尾帧。')
    if (!c.prompt) result.warn.push('请核对续拍动作与对白，避免重复已完成的表演。')
    if (effective.mode !== 'reference' && /<(Picture|Video|Audio)\s+\d+>/i.test(result.prompt))
      result.warn.push('手写提示词引用了未传入的素材。续拍时请移除旧的素材标签。')
  }
  return {
    ...result,
    refs: [...new Set([...effective.refs, ...(effective.tuning?.pins?.map((k) => k.image) ?? [])])],
  }
}
