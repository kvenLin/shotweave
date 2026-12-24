import { asset, cutInfo, cutReferences, type Project, type Shot } from './types'
import { bindingOf, linesOf, speakers } from './prep'
import { directionNotes, handoff } from './acting'
import { actionAdvice, beatPlan } from './action-timing'
import { readTime } from './practice'

// A pacing suggestion, not ASR. Long takes may need business after the line, not slower speech.
export function delivery(s: Shot) {
  const lines = linesOf(s.dialogue).filter((x) => x.text)
  let cursor = 0.32
  const beats = lines.map(({ role, text }, i) => {
    const punctuation = (text.match(/[，,；;…]/g) || []).length
    const length = Math.max(0.42, readTime(text) + Math.min(0.5, punctuation * 0.12))
    const turn = i > 0 && lines[i - 1].role !== role
    if (i) cursor += handoff(s, i, lines) ? -0.2 : turn ? 0.3 : 0.18
    const at = cursor
    cursor += length
    return { role, text, at, length, turn }
  })
  const expected = cursor + 0.48
  const factor = Math.min(1, s.seconds / expected)
  return {
    beats: beats.map((b) => ({
      ...b,
      at: +(b.at * factor).toFixed(2),
      length: +(b.length * factor).toFixed(2),
    })),
    suggestedSeconds: beats.length ? Math.ceil(expected) : null,
    spare: beats.length ? +(s.seconds - expected).toFixed(2) : 0,
  }
}

import { framesFor, secondsOf } from './quality'
export function direction(p: Project, s: Shot) {
  const i = p.shots.findIndex((item) => item.id === s.id)
  const adjacent = (x?: Shot) =>
    x
      ? {
          id: x.id,
          title: x.title,
          dialogue: x.dialogue,
          action: x.description,
          acting: x.acting,
          take: x.take,
          cut: cutInfo(x),
          review: x.review,
        }
      : null
  const b = bindingOf(p, s)
  const audio = s.refs.filter((id) => asset(p, id)?.kind === 'audio')
  const voices = speakers(s).map((role) => {
    const cast = p.cast?.find((c) => c.role === role)
    const bound = b.voices.find((v) => v.role === role)?.audio
    const sent = s.mode === 'reference' && bound && audio.includes(bound) ? bound : null
    return {
      role,
      sent,
      slot: sent ? audio.indexOf(sent) + 1 : null,
      confirmed: cast?.voiceConfirmed ? cast.audio : null,
      candidate: cast?.audio || null,
    }
  })
  const frames = framesFor(s)
  const plan = delivery({ ...s, seconds: frames / 24 })
  const advice = actionAdvice(s, p.shots[i - 1])
  if (s.motion)
    advice.push(
      '用 inspect_motion 比较未剪候选与引导，再传 center 复看接触点。按原片 ' +
        (s.motion.end - s.motion.start) +
        ' 帧核对节奏，检查每人的出招和反应。',
    )
  if (s.seconds > 15 || (s.seconds >= 7 && !plan.beats.length))
    advice.push(
      '长镜头先 inspect_prompt 传 continuity.mode=long，按预估窗口安排动作阶段。保持同机位、人物与运动方向，后段承接已完成的动作。',
    )
  if (s.take || p.shots[i - 1]?.take)
    advice.push(
      '多帧续拍可用 continuity.mode=extend。current 保留本镜选段，previous 仅产出新增画面。先核对实际出点及前 39 帧音画。',
    )
  if (p.shots[i - 1]?.take)
    advice.push(
      '先看前镜实际出点前的动作。插镜后找同机位，核对视线、光向、道具归属和运动方向。两镜有片后用 inspect_transition 连看连听。',
    )
  if (cutReferences(p, s).some((x) => x.stale)) advice.push('接戏参考的来源或剪点已变化，请重新核对。')
  if (plan.beats.length && s.mode !== 'reference')
    advice.push('本镜未发送音色。对白优先多参考，首尾帧模式只收图片。')
  for (const v of voices) {
    if (!v.sent) advice.push(v.role + ' 没有随镜头发送音色，先试听单人参考。')
    else if (v.confirmed && v.sent !== v.confirmed) advice.push(v.role + ' 单镜覆盖了已确认音色，请核对。')
  }
  if (plan.spare > 1.5)
    advice.push('比普通试读多出时间。核对犹豫发生在哪个字，给转折和收势留时间，避免把余量全留在两句之间。')
  if (plan.spare < -0.35) advice.push('对白偏密，试读后考虑留长或拆镜。')
  if (voices.length > 1 && !plan.beats.some((_, i) => handoff(s, i, plan.beats)))
    advice.push('双人同框时先交代左右位置，核对听者没有抢话，动作发生在触发它的词之后。')
  const takes = s.takes.map((id) => ({
    id,
    name: asset(p, id)?.name,
    duration: asset(p, id)?.duration,
    selected: s.take === id,
    continuity: asset(p, id)?.generation?.continuity,
    seams: asset(p, id)?.generation?.seams,
    observation: s.takeReviews?.[id] || null,
    generation: asset(p, id)?.generation,
    enhancement: asset(p, id)?.enhancement,
    motionCheck: asset(p, id)?.motionCheck,
  }))
  return {
    shot: s.id,
    title: s.title,
    notes: s.notes,
    cut: cutInfo(s),
    cutReferences: cutReferences(p, s),
    previous: adjacent(p.shots[i - 1]),
    next: adjacent(p.shots[i + 1]),
    mode: s.mode,
    motion: s.motion,
    actionBeats: s.motion && beatPlan(s.motion),
    timing: {
      requestedSeconds: s.seconds,
      frames,
      renderSeconds: secondsOf(frames),
      cues: s.tuning?.cues?.map((x) => ({ ...x, seconds: secondsOf(x.frame) })),
      pins: s.tuning?.pins,
      control: s.tuning?.control,
    },
    comparison: {
      unreviewed: takes.filter((t) => !t.observation).map((t) => t.id),
      shortlist: takes
        .filter((t) => t.observation?.recommendation === 'use' || t.observation?.recommendation === 'trim')
        .map((t) => t.id),
    },
    manual: !!s.prompt.trim(),
    voices,
    estimate: plan,
    advice,
    acting: s.acting,
    actingChecks: directionNotes(p, s),
    takes,
  }
}
