import { asset, type Project, type Shot, type Job, type RetakeRecord } from './types'
import type { Retake } from './contracts'
import { guard, jobs } from './base'
import { allowance, sameLines, retakeDraft } from './practice'
import { videoInfo } from './tela'
import { assess } from './assessment'

// Always reconstruct a detached shot from the original take. Never patch the timeline.
export function planRetake(p: Project, s: Shot, r: Retake, quality?: string, current?: Job) {
  const base = asset(p, r.take)
  const old = base?.generation
  guard(
    base?.kind === 'video' && s.takes.includes(base.id) && !base.archived && old && base.recipe,
    '需要本镜有生成记录的原片',
  )
  guard(
    !s.motion &&
      !old.pose &&
      !old.continuity &&
      !old.framePlan?.control &&
      !old.framePlan?.csv &&
      !s.tuning?.pins?.length,
    '动作、续拍与固定帧请用专用修复入口',
  )
  guard(s.review !== 'approved' && base.review !== 'approved', '本镜或原片已通过审核，保留人工选择')
  guard(
    s.takeReviews?.[r.take]?.recommendation === 'retake',
    '请先看画面、听原声并记录补拍理由。可剪版本先试剪。',
  )
  guard(!retakeDraft(p, s, r.take)?.stop, '连续两次同类问题，请先复核参考或改用分镜修复')
  const previous = s.takes.map((id) => asset(p, id)).find((v) => v?.retake?.base === r.take && !v.archived)
  if (previous) {
    guard(s.takeReviews?.[previous.id], '已经有新候选，请先复看')
    guard(s.takeReviews[previous.id].recommendation === 'retake', '已有可选或待复核的补拍结果，请先核对')
    guard(!retakeDraft(p, s, previous.id)?.stop, '连续两次同类问题，请先核对参考或拆镜')
  }
  guard(!quality || quality === old.quality, '补拍须沿用原版尺寸')
  guard(
    p.budgetPlan && (!current || p.budgetPlan.id === current.retake?.campaign),
    '尚未开启本轮智能补拍或原预算已撤销',
  )
  const cap = allowance(p, s, jobs, current?.id)
  const estimated = Math.max(1, Math.ceil(old.elapsedSeconds || old.seconds * 90))
  if (!current) {
    guard(cap.remaining > 0, '本轮该镜补拍次数已用完')
    guard(cap.seconds >= estimated, '本轮剩余时间不足以再拍一条，请先检查可剪区间')
  }
  const prompt = r.prompt ?? base.recipe
  const seed = r.seed ?? old.seed
  guard(prompt !== base.recipe || seed !== old.seed, '没有变化，不重复消耗预算')
  guard(sameLines(base.recipe, prompt), '补拍只调整表演或念法，不可增删台词或切换语言')
  const shot = { ...s, prompt, seed, seconds: old.seconds }
  const video = videoInfo(p, shot, old.quality, undefined, undefined, old.inference)
  for (const key of [
    'mode',
    'checkpoint',
    'size',
    'frames',
    'steps',
    'sampling',
    'music',
    'split',
    'framePlan',
    'engine',
    'engineVersion',
    'build',
    'budget',
  ] as const)
    guard(JSON.stringify(old[key]) === JSON.stringify(video[key]), '基准参数已变化，请复核 ' + key)
  guard(
    old.references &&
      JSON.stringify(old.references.map((v) => v.asset)) ===
        JSON.stringify([...shot.refs, ...(video.music?.guide ? [video.music.master] : [])]),
    '参考素材或顺序已变化',
  )
  guard(
    !s.takes.some((id) => {
      const a = asset(p, id)
      return (
        a?.recipe === prompt &&
        a.generation?.seed === seed &&
        JSON.stringify(a.generation.references) === JSON.stringify(old.references)
      )
    }),
    '已有相同原文、种子与参考的候选，请先查看',
  )
  const retake: RetakeRecord = {
    base: r.take,
    variable: r.prompt ? 'prompt' : 'seed',
    goal: r.goal,
    campaign: p.budgetPlan.id,
    estimated,
  }
  return { shot, retake, video, cap, hashes: old.references, source: assess(p, s).fingerprint }
}
