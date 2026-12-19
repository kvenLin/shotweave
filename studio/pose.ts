import type { z } from 'zod'
import type { tools } from './contracts'
import type { Motion } from './motion'
import { indexAt, motionLinked } from './motion'
import { asset, type Shot, type Project } from './types'
import { grids } from './continuity'
export type Pose = z.infer<typeof tools.inspect_pose.shape>['pose']
export type PoseReport = {
  weakFrames: number[]
  activeFrames: number
  validFrames: number
  meanArea: number
  maxArea: number
  jointErrorPx: number | null
  takeFrames: number[]
  sourceFrames: number[]
  matchedFrames: number[]
  pairs: number[]
}
export type PosePlan = ReturnType<typeof posePlan>
export type PoseCheck = {
  samples: number
  frames: number
  beforePx: number | null
  afterPx: number | null
}
export const parts = { body: '全身', arms: '双臂', legs: '双腿', head: '头部' }

function motionRange(m: Motion, opts: Pose) {
  const { start = m.start, end = m.end, role } = opts
  if (start < m.start || end > m.end || end - start < 2)
    throw Error('重绘区间至少两帧，并位于原片分镜内，结束帧不含')
  const actor = m.people.find((x) => x.role === role)
  if (!actor) throw Error('请指定当前动作分镜内的角色')
  const marks = [...(opts.marks ?? actor.marks ?? [])].sort((a, b) => a.frame - b.frame)
  if (!marks.length) throw Error('请提供该角色的原片位置框 marks')
  const inRange = (v: number) => v >= m.start && v < m.end
  marks.forEach((v, i) => {
    if (
      !inRange(v.frame) ||
      v.w < 0.02 ||
      v.h < 0.02 ||
      v.x + v.w > 1.000001 ||
      v.y + v.h > 1.000001 ||
      marks[i - 1]?.frame === v.frame
    )
      throw Error('角色框越界、过小或帧号重复')
  })
  let left = -1,
    right = -1
  for (const point of opts.beats ?? []) {
    const frame = indexAt(m, point.frame)
    if (
      !inRange(point.frame) ||
      point.takeFrame >= m.frames ||
      frame <= left ||
      point.takeFrame <= right ||
      (frame > 0 && point.takeFrame === 0) ||
      (frame < m.frames - 1 && point.takeFrame === m.frames - 1) ||
      Math.abs(frame - point.takeFrame) > Math.min(12, m.frames / 4)
    )
      throw Error('对时点须在本镜内严格递增，校正幅度最多四分之一镜且不超过 12 帧')
    left = frame
    right = point.takeFrame
  }
  const pins = new Set<string>()
  for (const p of opts.pins ?? []) {
    const jointPart = p.joint === 'nose' ? 'head' : /Shoulder|Elbow|Wrist/.test(p.joint) ? 'arms' : 'legs'
    if (opts.part !== 'body' && opts.part !== jointPart) throw Error('关节不属于当前重绘部位')
    const key = indexAt(m, p.frame) + '/' + p.joint
    if (!inRange(p.frame) || pins.has(key)) throw Error('关节位置超出本镜或同帧重复')
    pins.add(key)
  }
  return { ...opts, start, end, marks }
}

export function posePlan(p: Project, s: Shot, opts: Pose, size: string) {
  const m = s.motion
  if (!m || !motionLinked(s) || s.mode !== 'reference' || m.frames !== grids(s.seconds))
    throw Error('请选择保留原始引导、角色和时长的多参考动作镜头')
  const take = asset(p, opts.take)
  const guide = asset(p, m.guide)
  if (
    !s.takes.includes(opts.take) ||
    !take ||
    take.kind !== 'video' ||
    take.archived ||
    !guide ||
    guide.kind !== 'video' ||
    guide.archived ||
    take.id === guide.id ||
    take.id === m.source ||
    (take.motionSource && take.motionSource.guide !== m.guide)
  )
    throw Error('请选择同一动作引导下本镜的有效视频候选')
  if (take.width + 'x' + take.height !== size || Math.round(take.duration * 24) !== m.frames)
    throw Error('请选择和原候选相同的画质及完整帧数')
  if (m.frames > 124 || m.frames * take.width * take.height > 140000000)
    throw Error('请先拆为 124 帧以内的短镜头，1080 级建议约 2 秒')
  if (Math.abs(guide.width / guide.height / (take.width / take.height) - 1) > 0.08)
    throw Error('引导与候选构图比例不匹配，不能直接对齐关节')
  return {
    ...motionRange(m, opts),
    guide: m.guide,
    frames: m.frames,
    origin: m.start,
    limit: m.end,
    manualMarks: !!opts.marks,
  }
}
export function poseBlock(plan: PosePlan, report: PoseReport) {
  if (!report.validFrames || report.validFrames < report.activeFrames * 0.75)
    return '可用遮罩不足，请补关节或改用全身框并缩短范围'
  if (report.maxArea > 0.8) return '遮罩范围过大，请缩小角色框或选择局部'
  if (
    report.weakFrames.length > (plan.end - plan.start) * 0.4 &&
    !plan.manualMarks &&
    !plan.pins?.some((p) => p.frame >= plan.start && p.frame < plan.end)
  )
    return '多帧关节不可靠，请在预览中核对并补定位框或关节，再提交重绘'
  return ''
}
