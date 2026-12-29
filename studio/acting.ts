import type { Project, Shot } from './types'
import { linesOf, speakers } from './prep'

export const facialActions = {
  AU1: ['内眉抬起', 'inner brows lift'],
  AU2: ['外眉抬起', 'outer brows lift'],
  AU4: ['眉心压低', 'brows draw down and together'],
  AU5: ['上睑抬起', 'upper lids rise'],
  AU6: ['脸颊抬起', 'cheeks lift'],
  AU7: ['眼睑收紧', 'eyelids narrow'],
  AU9: ['鼻梁起皱', 'nose wrinkles'],
  AU10: ['上唇抬起', 'upper lip rises'],
  AU12: ['唇角上扬', 'lip corners lift'],
  AU14: ['唇角收紧', 'lip corners tighten'],
  AU15: ['唇角下垂', 'lip corners drop'],
  AU17: ['下巴抬起', 'chin skin bunches slightly'],
  AU20: ['嘴角横拉', 'lips stretch sideways'],
  AU23: ['嘴唇收紧', 'lips tighten'],
  AU24: ['双唇压合', 'lips press together'],
  AU25: ['双唇分开', 'lips part'],
  AU26: ['下颌放松', 'jaw drops slightly'],
} as const
export const scales = { close: '近景', medium: '中景', wide: '远景' } as const
export const skinStates = { natural: '自然', dry: '干燥', sweat: '微汗', rain: '淋雨' } as const
export const moves = {
  still: ['固定', 'Hold the camera still.'],
  push: ['缓推', 'Ease closer only as the reaction becomes visible.'],
  pull: ['拉远', 'Ease back to reveal the space around the subject.'],
  follow: ['跟拍', 'Follow the movement with a slight lag and settle when it ends.'],
  focus: ['移焦', 'Shift focus once to the new point of attention, without moving the camera.'],
} as const
export const topics = [
  'microacting',
  'facial-actions',
  'skin-realism',
  'image-realism',
  'dialogue-performance',
  'spatial-direction',
  'cinematography',
  'performance-review',
  'film-production',
  'visual-design',
  'art-review',
] as const
export const reviewLabels = {
  trigger: '反应时机',
  gaze: '眼神与空间',
  skin: '肤质光影',
  sync: '声画同步',
  continuity: '出点与接戏',
  retry: '单项调整',
} as const
export const portraitSkin =
  '真人写实定妆沿用本人肤色与年龄。保留鼻翼与眼下不同的细纹和少量原有瑕疵，侧光下只在鼻梁、颧骨局部反光，不磨皮、不额外加斑。'

export function skinCue(s: Shot, still = false) {
  const a = s.acting
  if (!a?.skin) return ''
  const scale = a.scale ?? 'medium'
  if (scale === 'wide') return 'Keep the original skin tone under the scene light.'
  const state = {
    natural: 'natural skin with restrained highlights',
    dry: 'dry matte skin with faint lip lines',
    sweat: 'a fine sheen at the hairline, cheeks mostly matte',
    rain: 'scattered rain beads catching the key light',
  }[a.skin]
  return [
    'Retain identity and age, ' + state + '.',
    scale === 'close'
      ? 'Keep fine lines under the eyes, uneven pores beside the nose and sparse highlights on the cheekbones. Preserve existing imperfections without smoothing.'
      : '',
    still
      ? ''
      : 'Keep texture anchored to the face as it moves. Reflections follow the light without flicker.',
  ]
    .filter(Boolean)
    .join(' ')
}

export function usesSkin(s: Shot, role: string) {
  return !!s.acting?.skin && (s.roles?.includes(role) || speakers(s).includes(role))
}

// The still should show only the final applicable state for each performer.
export function closingStates(s: Shot) {
  const lines = linesOf(s.dialogue).filter((l) => l.text)
  const exits = new Map<string, string>()
  for (const b of s.acting?.beats || []) {
    if (!b.exit || (!s.roles?.includes(b.role) && !lines.some((l) => l.role === b.role))) continue
    const line = b.line ? lines[b.line - 1] : undefined
    if (
      (b.line && !line) ||
      (b.word && !line?.text.includes(b.word)) ||
      (!b.line && b.at != null && b.at >= s.seconds)
    )
      continue
    exits.set(b.role, b.exit)
  }
  return [...exits].map(([name, state]) => name + ' · ' + state).join('。')
}
type Line = { role: string; text: string; at: number; length: number }
export function handoff(s: Shot, i: number, lines: { role: string }[]) {
  return (
    !s.prompt.trim() &&
    !s.motion &&
    !s.english.includes('||') &&
    s.acting?.interrupt === i + 1 &&
    i > 0 &&
    !!lines[i]?.role &&
    !!lines[i - 1]?.role &&
    lines[i].role !== lines[i - 1].role
  )
}

export function directionNotes(p: Project, s: Shot) {
  const a = s.acting
  if (!a) return []
  const prev = p.shots[p.shots.findIndex((x) => x.id === s.id) - 1]?.acting
  const lines = linesOf(s.dialogue).filter((x) => x.text)
  const cast = [...new Set([...(s.roles || []), ...lines.map((x) => x.role).filter(Boolean)])]
  const notes: string[] = []
  if (s.prompt.trim()) notes.push('已锁定原文，表演设计仅供核对，不会改写原文。')
  else if (s.motion || s.english.includes('||'))
    notes.push('动作引导或分窗镜头保留原编排，表演设计仅供核对。')
  if (a.scene && a.scene === prev?.scene && a.propIn && prev.propOut && a.propIn !== prev.propOut)
    notes.push(
      '同场持物记录不同，核对上镜「' + prev.propOut + '」到本镜「' + a.propIn + '」之间是否完成交接。',
    )
  if (a.interrupt && !handoff(s, a.interrupt - 1, lines))
    notes.push('打断未应用，请核对相邻对白的行号、说话人和原文模式。')
  if (a.move && a.move !== 'still' && !a.motive) notes.push('运镜缺少叙事动机，确认观众此刻需要看到什么。')
  if (
    s.mode === 'reference' &&
    cast.length &&
    s.refs.length &&
    !s.refs.some((id) => p.assets.some((x) => x.id === id && x.kind === 'image' && !x.archived)) &&
    !s.tuning?.pins?.length
  )
    notes.push('本镜没有实发人物图片，请核对定妆绑定或确认仅用音视频参考。')
  if (cast.length > 1 && !a.blocking) notes.push('多人镜头请核对左右站位、视线轴和道具归属。')
  const beats = a.beats || []
  if (beats.length && !a.intent) notes.push('补充人物目的和想掩饰的情绪。')
  if (
    cast.length > 1 &&
    lines.length &&
    beats.length &&
    !beats.some((b) => b.line && lines[b.line - 1]?.role !== b.role)
  )
    notes.push('核对听者反应，必要时在说话人的台词行上安排另一个角色的动作。')
  const seen = new Set<string>()
  for (const [i, b] of beats.entries()) {
    const tag = '第' + (i + 1) + '拍 · ' + b.role + ' '
    if (!cast.includes(b.role)) notes.push(tag + '未登记为出镜角色，本拍不写入自动原文。')
    if (b.line && !lines[b.line - 1]) notes.push(tag + '对白行不存在，本拍不写入自动原文。')
    if (b.word && (!b.line || !lines[b.line - 1]?.text.includes(b.word)))
      notes.push(tag + '触发词与对白不符，本拍不写入自动原文。')
    if (!b.word && !b.event && b.at == null && !b.line) notes.push(tag + '缺少触发事件或时间。')
    if (!b.gaze && a.scale !== 'wide') notes.push(tag + '请确认视线落点。')
    if (!b.exit) notes.push(tag + '未写明切出状态。')
    if (b.word && b.line && (lines[b.line - 1]?.text.split(b.word).length ?? 0) > 2)
      notes.push(tag + '触发词重复，按首次出现估时，建议选更长的片段。')
    if (!b.line && b.at != null && b.at >= s.seconds) notes.push(tag + '触发时间超出本镜目标时长。')
    if (b.at != null && b.line) notes.push(tag + '对白触发优先，忽略手填秒数。')
    if (!b.action && !b.au?.length && !b.gaze && !b.breath && !b.exit) notes.push(tag + '缺少可观察的反应。')
    if (
      b.au?.length &&
      (a.scale === 'wide' ||
        b.au.length > 2 ||
        (['AU23', 'AU24'].some((k) => b.au?.some((x) => x === k)) &&
          b.au.some((x) => x === 'AU25' || x === 'AU26')))
    )
      notes.push(
        tag +
          (a.scale === 'wide'
            ? '远景略去面部编码，请改用身体动作。'
            : '面部动作过多或相互冲突，请精简或分拍。'),
      )
    const key = JSON.stringify([b.role, b.line, b.word, b.at, b.event])
    if (seen.has(key)) notes.push(tag + '同一触发点安排了多次反应，检查动作是否冲突。')
    seen.add(key)
  }
  return notes
}

export function stage(s: Shot, roles: string[], lines: Line[], duration: number) {
  const a = s.acting
  if (!a || s.prompt.trim() || s.motion || s.english.includes('||')) return ''
  const cues = (a.beats || [])
    .flatMap((b, i) => {
      const n = roles.indexOf(b.role) + 1
      const line = b.line ? lines[b.line - 1] : undefined
      if (
        !n ||
        (!s.roles?.includes(b.role) && !lines.some((l) => l.role === b.role)) ||
        (b.line && !line) ||
        (b.word && !line?.text.includes(b.word))
      )
        return []
      // Keep quoted dialogue exclusively in the existing H3 tags. Times are trial-read estimates.
      const time = line
        ? line.at + (b.word ? (line.length * line.text.indexOf(b.word)) / line.text.length : 0)
        : b.at
      if (time != null && time >= (line ? duration : Math.min(s.seconds, duration))) return []
      const when = time == null ? '' : 'Around ' + time.toFixed(2) + 's, '
      const face =
        a.scale !== 'wide' && b.au?.length
          ? 'Subtle change: ' + b.au.map((k) => facialActions[k][1]).join(', ') + '.'
          : ''
      const response = [
        b.gaze && 'Gaze: ' + b.gaze,
        b.action,
        face,
        b.breath && 'Breath and delivery: ' + b.breath,
        b.exit && 'Settle into: ' + b.exit,
      ]
        .filter(Boolean)
        .join(' ')
      if (!response) return []
      return [
        {
          time: time ?? 0,
          i,
          text:
            when + (b.event ? 'on ' + b.event + ', ' : '') + '<Subject ' + n + '> (S' + n + ') ' + response,
        },
      ]
    })
    .sort((a, b) => a.time - b.time || a.i - b.i)
  return [
    a.scale && { close: 'Close-up.', medium: 'Medium shot.', wide: 'Wide shot.' }[a.scale],
    a.blocking,
    a.light,
    a.move && moves[a.move][1],
    skinCue(s),
    ...cues.map((x) => x.text),
  ]
    .filter(Boolean)
    .join(' ')
}
