import type { Motion, MotionInput } from './motion'
import type { Shot } from './types'

export const phases = [
  'windup',
  'contact',
  'evade',
  'react',
  'land',
  'recover',
  'cover',
  'reveal',
  'camera',
] as const
export const phaseLabels = {
  windup: '起势',
  contact: '接触',
  evade: '闪避',
  react: '受力',
  land: '落地',
  recover: '收势',
  cover: '遮挡',
  reveal: '揭开',
  camera: '运镜',
} satisfies Record<(typeof phases)[number], string>
export type Beat = NonNullable<MotionInput['beats']>[number]
export type Wipe = { start: number; end: number; split: number }
type Span = Pick<Motion, 'start' | 'end' | 'frames'>

export function sourceAt(m: Span, index: number, frames = m.frames) {
  return m.start + Math.round((index * (m.end - m.start - 1)) / (frames - 1))
}
export function indexAt(m: Span, frame: number, count = m.frames) {
  return Math.round(((frame - m.start) * (count - 1)) / (m.end - m.start - 1))
}

export function beatError(
  a: Pick<MotionInput, 'start' | 'end' | 'beats' | 'people' | 'mode' | 'foreground'>,
) {
  if ((a.beats?.length || a.foreground) && a.mode === 'frames')
    return '动作节拍与前景方向需要多参考，请选自动或多参考。'
  let last = a.start - 1
  for (const b of a.beats || []) {
    if (!Number.isInteger(b.frame) || b.frame < a.start || b.frame >= a.end)
      return '节拍必须在本镜原片帧范围内。'
    if (b.frame <= last) return '节拍请按原片帧号递增排列，同一帧的动作合并填写。'
    if (!/^[\x20-\x7e]{1,140}$/.test(b.english.trim()) || /[<>|[\]]/.test(b.english))
      return '节拍请填简短英文动作，不能嵌入提示词标签或分隔符。'
    for (const [, id] of b.english.matchAll(/\bS(\d+)\b/gi))
      if (+id < 1 || +id > a.people.length)
        return '节拍中的 S' + id + ' 没有对应角色，请按顺序添加角色或使用外观描述。'
    last = b.frame
  }
  return ''
}

// At most 60 s of 96x54 RGB probes. Reject isolated flashes, sustained night scenes,
// letterbox bars and gentle fades. A dip is a review cue, never an edit decision.
function darkLevel(frame: Uint8Array) {
  let sum = 0,
    bright = 0
  for (let i = 0; i < frame.length; i += 3) {
    const y = (frame[i] * 77 + frame[i + 1] * 150 + frame[i + 2] * 29) / 256
    sum += y
    if (y > 46) bright++
  }
  const mean = (sum * 3) / frame.length
  return { mean, dark: mean < 27 && (bright * 3) / frame.length < 0.055 }
}
export function findWipes(frames: Uint8Array[], start: number, maxSpan = 12): Wipe[] {
  const levels = frames.map(darkLevel),
    out: Wipe[] = []
  for (let i = 0; i < levels.length; ) {
    if (!levels[i].dark) {
      i++
      continue
    }
    const a = i
    while (i < levels.length && levels[i].dark) i++
    const b = i
    if (b - a < 2 || b - a > maxSpan || a < 2 || b > levels.length - 2) continue
    const edge = Math.min(levels[a - 2].mean, levels[b + 1].mean)
    if (edge < 48 || edge - Math.max(levels[a].mean, levels[b - 1].mean) < 27) continue
    // Balance covered handles on either side so the next shot can start hidden.
    const split = Math.ceil((a + b) / 2)
    if (split >= 3 && frames.length - split >= 3)
      out.push({ start: start + a, end: start + b, split: start + split })
  }
  return out
}

export function beatPlan(m: Motion, count = m.frames) {
  return (m.beats || []).map((b) => {
    const guideFrame = indexAt(m, b.frame)
    return { ...b, guideFrame, seconds: +(guideFrame / 24).toFixed(2), takeFrame: indexAt(m, b.frame, count) }
  })
}

export function actionPrompt(m: Motion) {
  const plan = beatPlan(m)
  const lines: string[] = []
  if (m.foreground)
    lines.push(
      'Foreground obstacles travel screen-' +
        m.foreground +
        ' throughout the move, independently of the performers.',
    )
  if (plan.length) {
    lines.push('Follow these beats in guide time. Do not anticipate a later action.')
    for (const b of plan)
      lines.push(
        'At ' + b.seconds.toFixed(2) + 's (' + b.phase + '), ' + b.english.replace(/[.]+$/, '') + '.',
      )
    if (plan.some((b) => b.phase === 'evade')) lines.push('Keep a visible gap on the dodge.')
    if (plan.some((b) => b.phase === 'land')) lines.push('Show support taking weight before the body rises.')
  }
  return lines.join(' ')
}

export function fightBlocking(text: string) {
  if (
    !/对打|格斗|搏斗|打斗|挥拳|出拳|扫腿|踢腿|过招|飞踢|\b(?:punch(?:es|ing)?|roundhouse|fistfight|sparring|sweep kick|flying kick)\b/i.test(
      text,
    )
  )
    return /翻身落地|翻摔落地/.test(text)
      ? 'Absorb the landing through the supporting limbs before lifting the head.'
      : ''
  const lines = [
    'Keep the same fighter on each trajectory. Show the weight shift before the strike, then follow its momentum.',
  ]
  if (/闪避|闪过|躲过|避开|扑空|\b(?:dodge[sd]?|miss(?:es|ed)?)\b/i.test(text))
    lines.push('Leave a clear gap on the missed strike. No recoil from a miss.')
  else lines.push('Only show impact recoil after visible contact.')
  if (/落地|着地|落脚|\bland(?:s|ing)?\b/i.test(text))
    lines.push('Absorb the landing through the supporting limbs before lifting the head.')
  return lines.join(' ')
}

export function actionAdvice(s: Shot, previous?: Shot) {
  const m = s.motion,
    advice: string[] = []
  if (!m) {
    if (fightBlocking(s.description + ' ' + s.english))
      advice.push(
        '每镜先交代支撑脚、相对位置与攻击方向。写清击中还是闪过，接触后再受力。落地先承重，遮满再切，复看接点两侧。',
      )
    return advice
  }
  const before = previous?.motion
  if (
    before &&
    before.source === m.source &&
    before.end === m.start &&
    before.foreground &&
    m.foreground &&
    before.foreground !== m.foreground
  )
    advice.push('相邻原片的前景横移方向反转，核对柱、树等遮挡物的出入边和转场意图。')
  for (const w of m.wipes || [])
    advice.push(
      '原片 ' +
        w.start +
        '–' +
        (w.end - 1) +
        ' 帧短暂全暗。若确认遮满且后半招抢拍，可拆成 [' +
        m.start +
        ', ' +
        w.split +
        ') 和 [' +
        w.split +
        ', ' +
        m.end +
        ')，前段止于遮挡，后段揭开再出招。',
    )
  if (m.beats?.length && s.prompt.trim()) advice.push('手写提示词保留原文，需自行核对引导秒数与节拍。')
  const order = m.beats?.map((b) => b.phase) ?? []
  if (order.includes('react') && order.indexOf('contact') > order.indexOf('react'))
    advice.push('受力早于本镜首次接触。核实是否承接前一镜，否则将受力移至接触之后。')
  if (m.beats?.length && s.english.includes('||') && !s.prompt.trim())
    advice.push('节拍已按整镜定时，英文动作请写成单镜，避免用 || 重复节拍。')
  if (m.people.some((p) => p.marks?.some((b) => b.h < 0.08)))
    advice.push(
      '人物框不足画高的 8%，只核对剪影、运动方向和落点。需要四肢细节时单独放大拍摄后按轨迹合回，检查重复人影。',
    )
  return advice
}
