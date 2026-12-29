import { artPrompt, artWarnings } from './art-model'
import { asset, cutInfo, cutReferences, type Project, type Shot, type Target, type ImageTask } from './types'
import { portraitSkin, skinCue, usesSkin, closingStates } from './acting'
import { compose, shotLook } from './prompts'
import { motionLinked } from './motion'
import { actionAdvice } from './action-timing'
import { grids } from './continuity'
import { bindingOf, linesOf, speakers, voiceFor, castFor } from './prep'

export function stillPlan(p: Project, s: Shot, target: Target = 'reference') {
  const b = bindingOf(p, s)
  const cast = castFor(p, s)
  const refs = [...new Set([...cast.map((c) => c.portrait?.id || ''), b.first, b.last, ...b.extras])].filter(
    (id) => {
      const a = asset(p, id)
      return a?.kind === 'image' && !a.archived && a.review !== 'changes'
    },
  )
  const purpose = {
    first: '首帧。动作发生之前，人物还没有提前做出反应。',
    last: '尾帧。动作已经完成，保留自然停顿，注意与下一镜衔接。',
    reference: '场景或人物参考图。明确轮廓、构图与光线。',
  }[target]
  const prompt = [
    p.ratio + ' · ' + s.style + ' · ' + purpose,
    shotLook(p.look),
    artPrompt(p, s),
    s.description || s.english,
    s.acting?.blocking,
    s.acting?.light,
    skinCue(s, true),
    target === 'last' && closingStates(s),
    s.notes,
    ...cast.map(
      (c) =>
        c.role + (c.portrait ? '（沿用已确认定妆照）' : '') + (c.description ? '，' + c.description : ''),
    ),
    '保持人物身份、镜头轴线和光线连续。眼神和手势自然，不在画面中写台词或标注。',
  ]
    .filter(Boolean)
    .join('\n')
  return { refs, cast, prompt, warn: artWarnings(p, s), engine: 'client_image_tool' }
}

// The preview and the actual submission must agree on which images leave the machine.
export function picturePlan(p: Project, t: Pick<ImageTask, 'shot' | 'role' | 'target' | 'source' | 'note'>) {
  const s = p.shots.find((v) => v.id === t.shot)
  const plan = s && t.target !== 'portrait' ? stillPlan(p, s, t.target) : undefined
  const cast = plan?.cast ?? castFor(p).filter((c) => c.role === t.role)
  const refs = [...new Set([t.source, ...(plan?.refs ?? []), ...cast.map((c) => c.portrait?.id)])].filter(
    (id): id is string => !!id,
  )
  const subject = t.role
    ? '为「' + t.role + '」绘制清晰的单人定妆照，保留身份、发型、服饰和真实细节。'
    : '单张参考图'
  const base =
    plan?.prompt ||
    [
      p.ratio,
      shotLook(p.look),
      subject,
      artPrompt(p),
      cast[0]?.description,
      t.role && p.shots.some((x) => usesSkin(x, t.role!)) && portraitSkin,
    ]
      .filter(Boolean)
      .join('\n')
  return { cast, refs, prompt: [base, t.note && '本次要求\n' + t.note].filter(Boolean).join('\n') }
}

function fingerprint(input: unknown) {
  const t = JSON.stringify(input)
  let h = 2166136261
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16) + '-' + t.length
}
const compact = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
const snippet = (s?: Shot) =>
  s && {
    id: s.id,
    title: s.title,
    dialogue: s.dialogue,
    description: s.description,
    english: s.english,
    acting: s.acting ?? undefined,
    first: s.binding?.first,
    last: s.binding?.last,
    refs: s.refs,
    cut: cutInfo(s),
  }
import { controlPlan, framesFor } from './quality'
import { spokenText, normalizedWords } from './practice'
export function assess(p: Project, s: Shot) {
  const index = p.shots.findIndex((v) => v.id === s.id),
    previous = p.shots[index - 1],
    next = p.shots[index + 1]
  const b = bindingOf(p, s)
  const lines = linesOf(s.dialogue),
    script = compact(p.script)
  const prompt = compose(p, s)
  const issues: string[] = [],
    errors: string[] = []
  const action = s.description + ' ' + s.english
  try {
    controlPlan(p, s, framesFor(s), s.seconds > 15)
    if (s.tuning?.control && s.model !== 'int8' && s.model !== 'auto')
      errors.push('结构控制需要选择 INT8 权重')
  } catch (e) {
    errors.push((e as Error).message)
  }
  const names = speakers(s)
  if (s.motion) {
    const m = s.motion
    issues.push(...actionAdvice(s, previous))
    if (!motionLinked(s) || !asset(p, m.guide) || asset(p, m.guide)?.archived)
      errors.push('动作绑定已变化，请重新准备动作参考。')
    if (asset(p, m.source)?.review === 'changes') errors.push('动作原片已退回，请重新选择原片。')
    if (s.mode === 'reference' && s.prompt.trim()) {
      const video = s.refs.filter((id) => asset(p, id)?.kind === 'video').indexOf(m.guide) + 1
      if (!s.prompt.includes('<Video ' + video + '>'))
        issues.push('手写原文未指明动作引导视频，请核对视频编号。')
    }
    if (grids(s.seconds) !== m.frames) errors.push('动作引导与生成帧数已不同，请恢复时长或重新准备动作参考。')
    for (const person of m.people)
      if (!person.portrait) issues.push(person.role + ' 仅随引导视频入镜，缺少独立造型图。')
    if (m.wide) issues.push('远景人物需放大检查轮廓、落点及遮挡。')
  }
  for (const c of castFor(p, s)) {
    const actual = b.voices.find((v) => v.role === c.role)?.audio
    if (c.voice && actual && c.voice.id !== actual)
      issues.push(c.role + ' 使用了单镜音色，与已确认音色不同。')
    if (c.portrait && s.mode === 'reference' && !s.refs.includes(c.portrait.id))
      issues.push(c.role + ' 已确认定妆照，尚未加入本镜参考。')
  }
  const missed = lines.filter((l) => compact(l.text) && !script.includes(compact(l.text)))
  if (!script) issues.push('剧本尚未填写，暂时无法核对台词。')
  else if (missed.length)
    issues.push('剧本中未找到「' + missed[0].text.slice(0, 32) + '」，请核对是否临时改词。')
  if (!action.trim()) issues.push('补充人物位置、动作和机位，便于判断首尾姿态。')
  if (s.mode === 'text' && s.refs.length) errors.push('纯文本模式不能提交素材，请切换生成模式。')
  if (s.mode === 'reference' && !s.refs.length && !s.tuning?.pins?.length)
    errors.push('多参考模式至少需要一份素材。请在素材准备里套用定妆或添加参考，也可手动选择纯文字。')
  if (
    s.mode === 'frames' &&
    (!b.first || s.refs.length > 2 || s.refs.some((id) => asset(p, id)?.kind !== 'image'))
  )
    errors.push('首尾帧模式必须选一张首帧，尾帧可选，只能提交图片。')
  if (s.mode !== 'reference' && b.voices.some((v) => v.audio))
    issues.push('此模式不会发送音色。要保持人物声音，请改用多参考。')
  if (s.mode === 'reference' && b.last)
    issues.push('多参考里的尾图只引导构图。要精确约束起止画面，请用首尾帧模式。')
  if (s.refs.some((id) => asset(p, id)?.review === 'changes')) errors.push('使用了已退回的素材，请更换。')
  if (lines.length > 0 && b.voices.length > 1 && lines.some((l) => !l.role))
    issues.push('多人对白缺少说话人，请在每行写「角色名：台词」并核对音色顺序。')
  const missing = names.filter((role) => !b.voices.some((v) => v.role === role && v.audio))
  if (missing.length) issues.push(missing.join('、') + ' 尚无音色参考，可按角色绑定。')
  if (names.length && b.voices.some((v) => v.audio && !names.includes(v.role)))
    issues.push('有音色未匹配到说话人，请核对角色名。')
  if (lines.length && !s.prompt && lines.some((x) => x.text.length > 32))
    issues.push('单句较长，建议按换气位置拆成两句。')
  if (/然后|接着|随后|紧接着|and then/gi.test(action) && s.seconds < 5)
    issues.push('短镜头连续动作偏多，建议延长或拆镜。')
  if (s.prompt) {
    if (spokenText(s.prompt) !== normalizedWords(lines.map((l) => l.text).join('')))
      issues.push('H3 原文中的对白与分镜不一致，请核对手写版本。')
    for (const [tag, kind] of [
      ['Picture', 'image'],
      ['Audio', 'audio'],
      ['Video', 'video'],
    ]) {
      const count = new Set([
        ...s.refs.filter((id) => asset(p, id)?.kind === kind),
        ...(kind === 'image' ? (s.tuning?.pins?.map((pin) => pin.image) ?? []) : []),
      ]).size
      const mentions = Array.from(
        s.prompt.matchAll(new RegExp('<' + tag + '\\s+(\\d+)>', 'gi')),
        (m) => +m[1],
      )
      if (mentions.some((n) => n < 1 || n > count))
        errors.push(tag + ' 编号超出实际引用数量，请修正原文或素材。')
      else if (kind === 'audio' && count > new Set(mentions).size)
        issues.push('手写原文未明确引用所有音色，请核对 <Audio n>。')
    }
  }
  if (prompt.prompt.length > 12000) errors.push('原文超出提交上限 12000 字符，请精简重复动作再预览。')
  for (const msg of prompt.warn) {
    if (msg.includes('手写提示词') || (!s.prompt && msg.includes('缺少具体'))) errors.push(msg)
    else if (!s.prompt || !/(本地规则|缺少具体|音色数量)/.test(msg)) issues.push(msg)
  }
  const [rw, rh] = p.ratio.split(':').map(Number)
  const motion = /拥抱|靠近|亲吻|回头|转身|抬手|举起|放下|起身|离开|入画|出画|turns?|leaves?|embrace/i.test(
    action,
  )
  const check = (slot: 'first' | 'last') => {
    const a = asset(p, b[slot]),
      start = slot === 'first'
    if (a?.review === 'changes') return { action: 'redo', why: a.note || '素材已退回，建议换图或重新生成。' }
    if (!a) {
      if (start && s.mode === 'frames') return { action: 'redo', why: '需要动作前的姿态。请导入或生成首帧。' }
      if (start && previous?.take)
        return {
          action: 'optional',
          why: '续接动作先看已选版本出点前的画面，插镜后可从更早的同机位提取参考。',
        }
      if (start && previous && bindingOf(p, previous).last)
        return { action: 'consider', why: '上一镜已有尾帧，可先检查能否沿用。' }
      if (!start && motion)
        return { action: 'consider', why: '有明显姿态变化，建议用尾图检查动作落点和下一镜衔接。' }
      return { action: 'optional', why: start ? '纯文字或参考图可直接试拍。' : '可让模型自然结束动作。' }
    }
    if (Math.abs(a.width / a.height / (rw / rh) - 1) > 0.1)
      return { action: 'consider', why: '素材比例偏离项目画幅，请检查裁切，必要时重做。' }
    if (start && s.mode === 'frames' && previous && bindingOf(p, previous).last === a.id)
      return { action: 'keep', why: '已沿用上镜尾帧，核对机位和视线。' }
    if (start && /抬手|竖起|手指|举起/.test(action) && lines.length)
      return { action: 'consider', why: '检查提问前是否已经抬手。若动作抢先，重做首帧。' }
    return { action: 'keep', why: '尺寸与状态可用，请看图核对人物和姿态。' }
  }
  const first = check('first'),
    last = check('last')
  const hash = fingerprint([
    p.script,
    ...(p.art ? [p.art.style, s.art] : []),
    p.look,
    p.ratio,
    snippet(previous),
    snippet(s),
    snippet(next),
    cutReferences(p, s),
    s.seconds,
    s.mode,
    s.prompt,
    s.notes,
    b,
    s.roles,
    ...(s.motion ? [s.motion] : []),
    ...(s.tuning ? [s.tuning] : []),
    castFor(p, s),
    s.refs.map((id) => asset(p, id)?.review),
  ])
  const assessment = s.assessment?.fingerprint === hash ? s.assessment : undefined
  const requests = s.requests?.filter((x) => !x.closed) || []
  const attention =
    errors.length > 0 ||
    issues.length > 0 ||
    requests.length > 0 ||
    [assessment?.first ?? first.action, assessment?.last ?? last.action].some(
      (x) => x === 'redo' || x === 'consider',
    )
  return {
    id: s.id,
    index: index + 1,
    title: s.title,
    errors,
    issues,
    first,
    last,
    attention,
    fingerprint: hash,
    assessment,
    stale: !!s.assessment && !assessment,
    requests,
    sentRefs: [...new Set([...s.refs, ...(s.tuning?.pins?.map((k) => k.image) ?? [])])],
  }
}
export function context(p: Project, s: Shot) {
  const check = assess(p, s)
  return {
    ...check,
    acting: s.acting,
    description: s.description,
    dialogue: s.dialogue,
    notes: s.notes,
    feedback: s.feedback,
    cut: cutInfo(s),
    cutReferences: cutReferences(p, s),
    previous: snippet(p.shots[check.index - 2]),
    next: snippet(p.shots[check.index]),
    binding: bindingOf(p, s),
    cast: castFor(p, s),
    voices: voiceFor(p, s),
    motion: s.motion,
  }
}
