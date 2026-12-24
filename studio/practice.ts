import { asset, cutInfo, type Project, type Shot, type TakeReview, type Job } from './types'
import { speakers, bindingOf, linesOf } from './prep'
import type { Lesson } from './contracts'

export const issueNames = {
  expression: '表情',
  speaker: '声音归属',
  timing: '反应时机',
  identity: '人物一致性',
  continuity: '接戏',
  motion: '动作',
  other: '其他',
} as const
export const normalizedWords = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
export const dialogueParts = (prompt: string) =>
  [...prompt.matchAll(/<d>\s*(?:\[[^\]\r\n]{1,48}\]\s*)?([\s\S]*?)<\/d>/gi)].map((m) => m[1].trim())
export function spokenText(prompt: string) {
  return normalizedWords(dialogueParts(prompt).join(''))
}
// Check what was sent for this specific take, even if later script edits have changed the line.
export function takeDialogue(s: Shot, recipe?: string) {
  if (!recipe) return
  const lines = dialogueParts(recipe)
  const planned = linesOf(s.dialogue).map((v) => v.text)
  const notes: string[] = []
  if (normalizedWords(lines.join('')) !== normalizedWords(planned.join('')))
    notes.push('此版实发台词与当前分镜有差异。先对照本版原文试听，补拍沿用本版。')
  if (lines.length > 1 && speakers(s).length === 1)
    notes.push('同一人分了多个对白标签，逐句试听是否变成对话。')
  const repeated = lines
    .join(' ')
    .match(
      /(?:^|[\s,，。…!?！？])([a-z][a-z’-]*|[\u3400-\u9fff]{1,4})(?:[\s,，。…!?！？.、]+\1)(?=$|[\s,，。…!?！？.、])/iu,
    )
  if (repeated && speakers(s).length === 1)
    notes.push('听清每一次「' + repeated[1] + '」，分别核对说话人和嘴角变化。')
  return { lines, notes }
}
export function sameLines(before: string, after: string) {
  const tag = /<d>\s*(\[[^\]\r\n]{1,48}\])?\s*([^<>]+)<\/d>/gi
  // Allow a single speaker's adjacent labels to merge, but preserve the language of every word.
  function sequence(text: string) {
    const parts = [...text.matchAll(tag)]
    if (
      parts.length !== (text.match(/<d>/gi) || []).length ||
      parts.length !== (text.match(/<\/d>/gi) || []).length
    )
      return
    const chunks: { lang: string; words: string }[] = []
    for (const part of parts) {
      const lang = (part[1] || '').toLowerCase(),
        words = normalizedWords(part[2])
      const prior = chunks.at(-1)
      if (prior?.lang === lang) prior.words += words
      else chunks.push({ lang, words })
    }
    return JSON.stringify(chunks)
  }
  const old = sequence(before)
  return old !== undefined && old === sequence(after)
}
export function readTime(s: string) {
  const words = (s.match(/[a-z]+(?:['’][a-z]+)*/gi) || []).length
  const characters = (s.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\d]/g) || []).length
  return words / 2.6 + characters / 4.35
}
export function classify(text: string): Lesson['issue'] {
  if (/串声|串音|换声|男声|女声|抢话|错人|speaker|音色/.test(text)) return 'speaker'
  if (/嘴角|眼神|表情|笑|哭|露齿|下颌/.test(text)) return 'expression'
  if (/抢拍|太早|太晚|提前|滞后|停顿|过快|过慢|语速/.test(text)) return 'timing'
  if (/定妆|五官|换脸|变脸/.test(text)) return 'identity'
  if (/道具|接戏|接不上|跳轴|光向/.test(text)) return 'continuity'
  if (/脚|拳|击|动作|穿模/.test(text)) return 'motion'
  return 'other'
}
export function lessonFor(review: TakeReview): Lesson | undefined {
  if (review.lesson) return review.lesson
  if (review.recommendation !== 'retake' && !review.observations?.retry) return
  const notes = [review.performance, review.sound].join(' ')
  return {
    issue: classify(notes),
    keep: '沿用原片条件，核实需要保留的部分',
    adjust: (review.observations?.retry || notes).slice(0, 420),
  }
}
// A draft for a director to check. Never rewrite stage directions between lines.
export function retakeDraft(p: Project, s: Shot, take: string) {
  const a = asset(p, take),
    review = s.takeReviews?.[take]
  if (!a?.generation || !a.recipe || a.archived || review?.recommendation !== 'retake') return
  const lesson = lessonFor(review)!
  const parent = a.retake && s.takeReviews?.[a.retake.base]
  if (parent?.recommendation === 'retake' && lessonFor(parent)?.issue === lesson.issue)
    return { stop: true, reason: '连续两条出现相同问题。先检查首尾帧、声音绑定或拆镜，停止自动重抽。' }
  const script = a.recipe
  const cues = [lesson.adjust, review.performance, review.sound].join(' ')
  const blocks = [...script.matchAll(/<d>\s*(\[[^\]\r\n]{1,48}\])?\s*([^<>]*)<\/d>/gi)]
  let prompt = script
  let cue = ''
  if (lesson.issue === 'speaker' && speakers(s).length === 1) {
    const safe =
      blocks.length > 1 &&
      blocks.every(
        (b, i) =>
          b[1] === blocks[0][1] &&
          (!i ||
            /^[\s,…。.!?，、；;—]*$/.test(
              script.slice(blocks[i - 1].index! + blocks[i - 1][0].length, b.index),
            )),
      )
    if (safe)
      prompt =
        script.slice(0, blocks[0].index) +
        '<d>' +
        (blocks[0][1] || '') +
        ' ' +
        blocks.map((b) => b[2].trim()).join(' ') +
        '</d>' +
        script.slice(blocks.at(-1)!.index! + blocks.at(-1)![0].length)
    cue =
      'Only the same speaker delivers every line in one consistent voice, including repeated calls and breaths. The listener stays silent.'
  }
  if (
    lesson.issue === 'expression' &&
    /笑|露齿|嘴角/.test(cues) &&
    /担心|担忧|沉住|下沉|压低|不笑|误笑|像在笑|牵起|不抬|露齿/.test(cues)
  ) {
    prompt = script.replace(
      /(?:gently )?presses (?:his|her) lips together/i,
      'lets the jaw rest with lips slightly apart',
    )
    cue =
      'The speaker keeps relaxed cheeks and low, still lip corners. The lips barely part on the first syllable. Let the breath carry the strain.'
  }
  if (lesson.issue === 'timing' && /太早|抢拍|提前|还没/.test(cues))
    cue = 'The listener finishes hearing the cue before reacting. Eyes move first, then the body follows.'
  if (!cue || script.includes(cue))
    return { stop: false, reason: '请结合原片和记忆，只改一处。没有可安全自动替换的段落。' }
  const point = prompt.search(/\s*(?:overall_soundscape|non_diegetic_music)\s*:/i)
  const offset = point < 0 ? prompt.length : point
  prompt = prompt.slice(0, offset) + ' ' + cue + prompt.slice(offset)
  if (prompt.length > 12000) return { stop: false, reason: '原文接近长度上限，请先精简。' }
  return { stop: false, reason: lesson.adjust.slice(0, 240), prompt, cue }
}
export function nextRetake(p: Project, s: Shot, jobs: Job[]) {
  // A previous rejection is history once a newer version exists.
  const take = s.takes.find((id) => !asset(p, id)?.archived)
  if (
    !take ||
    s.review === 'approved' ||
    asset(p, take)?.review === 'approved' ||
    jobs.some((j) => j.project === p.id && j.shot === s.id && (j.state === 'running' || j.state === 'queued'))
  )
    return []
  const draft = retakeDraft(p, s, take)
  if (!draft) return []
  return [
    {
      shot: s.id,
      take,
      lesson: lessonFor(s.takeReviews![take]),
      allowance: allowance(p, s, jobs),
      selected: s.take,
      stop: draft.stop,
      reason: draft.reason,
    },
  ]
}
export function routeFor(p: Project, s: Shot) {
  const speaking = speakers(s),
    b = bindingOf(p, s)
  const missing = speaking.filter(
    (role) =>
      !b.voices.some(
        (v) =>
          v.role === role &&
          v.audio &&
          s.refs.includes(v.audio) &&
          asset(p, v.audio)?.kind === 'audio' &&
          !asset(p, v.audio)?.archived,
      ),
  )
  const hasFrames = !!(b.first || b.last)
  if (s.dialogue.trim() && !speaking.length)
    return {
      mode: s.mode,
      label: '先标记说话人',
      reason: '对白缺少角色名。用「角色名：台词」分行，才能逐人核对音色。',
    }
  if (s.motion || s.tuning?.control)
    return {
      mode: 'reference',
      label: '动作引导',
      reason: '先核对支撑、接触和落点。整段姿态控制需多参考 INT8。',
    }
  if (s.seconds > 15)
    return { mode: s.mode, label: '连续长镜头', reason: '按窗口推进动作，每段只说该段台词。先检查接续处。' }
  if (speaking.length) {
    return {
      mode: 'reference',
      label: '多参考对白',
      reason: [
        missing.length
          ? '未实发 ' + missing.join('、') + ' 的音色。先试听单人样本。'
          : '已绑定音色，试听并检查说话顺序。',
        hasFrames ? '若必须精确卡住首尾帧，可保留首尾帧模式，但不发送音色。' : '',
      ].join(''),
    }
  }
  if (hasFrames && !b.extras.length && (s.mode === 'frames' || b.last || !s.roles?.length))
    return { mode: 'frames', label: '首尾帧', reason: '优先约束起落构图，确认起幅还未做出反应。' }
  if (s.roles?.length || b.extras.length)
    return { mode: 'reference', label: '多参考', reason: '优先保留角色造型、神态与空间关系，核对参考顺序。' }
  return { mode: 'text', label: '文生空镜', reason: '有固定地标或必须对齐的画面时先准备首帧。' }
}

type Recall = {
  lesson: Lesson
  source: string
  take?: string
  id?: string
  status: string
  priority: number
  shot?: string
}
export function coaching(p: Project, s: Shot, library: Project['playbook'] = []) {
  const memory: Recall[] = []
  const position = p.shots.findIndex((x) => x.id === s.id)
  const roles = new Set([...(s.roles || []), ...speakers(s)])
  const shared = (x: Shot) => x.refs.some((ref) => s.refs.includes(ref) && asset(p, ref)?.kind === 'image')
  const related = (x: Shot) => [...(x.roles || []), ...speakers(x)].some((v) => roles.has(v))
  const sameScene = (x: Shot) => !!s.acting?.scene && s.acting.scene === x.acting?.scene
  const earlier = p.shots.slice(0, position).reverse()
  const prev = s.acting?.scene ? earlier.find(sameScene) : earlier[0]
  const anchor = earlier.find((x) => x.take && shared(x) && (!s.acting?.scene || sameScene(x)))
  for (const x of p.shots) {
    const priority = x.id === s.id ? 10 : shared(x) ? 7 : sameScene(x) ? 5 : related(x) ? 3 : 0
    if (!priority) continue
    for (const [id, review] of Object.entries(x.takeReviews || {})) {
      const a = asset(p, id)
      if (!a || a.archived || !x.takes.includes(id)) continue
      const lesson = lessonFor(review)
      if (!lesson) continue
      const approved = x.take === id && x.review === 'approved' && review.recommendation !== 'retake'
      memory.push({
        lesson,
        source: x.title,
        shot: x.id,
        take: id,
        status: approved
          ? '人工选用'
          : review.by === 'human'
            ? '人工观察'
            : review.recommendation === 'retake'
              ? '避坑'
              : '试拍观察',
        priority: priority + (approved ? 3 : review.by === 'human' ? 2 : 0),
      })
    }
    const feedback = [x.feedback, ...(x.requests || []).filter((r) => !r.closed).map((r) => r.body)]
      .filter(Boolean)
      .join(' ')
    if (feedback && (x.id === s.id || sameScene(x) || shared(x)))
      memory.push({
        source: x.title,
        shot: x.id,
        status: '人工意见',
        priority: priority + 6,
        lesson: { issue: classify(feedback), keep: '保留已选镜头', adjust: feedback.slice(0, 420) },
      })
  }
  const cues = [s.description, s.notes, s.dialogue, s.feedback, s.acting?.intent].join(' ')
  for (const v of library) {
    const match =
      memory.some((r) => r.lesson.issue === v.lesson.issue) ||
      (v.lesson.issue !== 'other' && v.lesson.issue === classify(cues))
    const relevant =
      match ||
      (speakers(s).length && ['timing', 'speaker', 'expression'].includes(v.lesson.issue)) ||
      (s.motion && v.lesson.issue === 'motion')
    if (relevant)
      memory.push({
        lesson: v.lesson,
        id: v.id,
        source: '全局导演记忆',
        status: '人工收录',
        priority: match ? 12 : 6,
      })
  }
  const history = memory.sort((a, b) => b.priority - a.priority).slice(0, 8)
  const state = (x?: Shot) =>
    x && {
      id: x.id,
      title: x.title,
      scene: x.acting?.scene,
      cut: cutInfo(x),
      blocking: x.acting?.blocking,
      light: x.acting?.light,
      prop: x.acting?.propOut,
      exit: x.acting?.beats?.at(-1)?.exit,
      observation: x.takeReviews?.[x.take]?.observations?.continuity,
    }
  const risks: string[] = []
  if (s.dialogue.trim() && readTime(s.dialogue.replace(/^[^：:\n]{1,32}[:：]/gm, '')) > s.seconds)
    risks.push('按正常语速，台词可能超出本镜时长。核对气口和收势。')
  if (s.prompt.trim()) risks.push('已锁定 H3 原文。修改分镜或表演说明不会更新实发原文。')
  if (speakers(s).length === 1 && dialogueParts(s.prompt).length > 1)
    risks.push('同一人有多个对白标签，试听是否变成问答。需要连读时尝试合为一段。')
  if (s.acting?.propIn && prev?.acting?.propOut && sameScene(prev) && s.acting.propIn !== prev.acting.propOut)
    risks.push('同场道具变化，确认交接过程。')
  if (s.acting?.light && prev?.acting?.light && sameScene(prev) && s.acting.light !== prev.acting.light)
    risks.push('同场光向说明有变化，核对是否有动机。')
  if (anchor && anchor.id !== prev?.id)
    risks.push('跨插镜复用参考，回看「' + anchor.title + '」真实出点，避免重复动作。')
  if (s.mode === 'frames' && speakers(s).length) risks.push('首尾帧模式只送图片，无法同时锁定音色。')
  if (s.mode === 'reference')
    for (const c of p.cast || []) {
      if (roles.has(c.role) && c.portraitConfirmed && c.portrait && !s.refs.includes(c.portrait))
        risks.push(c.role + ' 的已确认定妆图未在实发列表中，请核对本镜覆盖。')
    }
  const variants = s.takes.map((t) => asset(p, t)).filter((a) => a?.generation && a.recipe && !a.archived)
  const deltas = variants.slice(0, 6).flatMap((v, i) => {
    const b = v?.retake ? asset(p, v.retake.base) : variants[i + 1]
    if (!v || !b?.generation || !v.generation) return []
    const fields = (
      [
        ['原文', v.recipe, b.recipe],
        ['种子', v.seed, b.seed],
        ['帧数', v.generation.frames, b.generation.frames],
        ['参考', v.generation.references, b.generation.references],
        ['采样', v.generation.sampling, b.generation.sampling],
        ['模型', v.generation.checkpoint, b.generation.checkpoint],
        ['尺寸', v.generation.size, b.generation.size],
      ] as const
    )
      .filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b))
      .map(([name]) => name)
    return [{ take: v.id, base: b.id, fields, goal: v.retake?.goal }]
  })
  return {
    memory: history,
    previous: state(prev),
    anchor: state(anchor),
    route: routeFor(p, s),
    risks,
    deltas,
  }
}

export function allowance(p: Project, s: Shot, jobs: Job[], skip?: string) {
  const plan = p.budgetPlan
  if (!plan) return { remaining: 0, seconds: 0, attempts: 0 }
  const active = jobs.filter((j) => j.id !== skip && j.project === p.id && j.retake?.campaign === plan.id)
  const attempts = active.filter((j) => j.shot === s.id).length
  const used = active.reduce((total, j) => {
    if (j.state === 'queued' || j.state === 'running')
      return (
        total +
        Math.max(
          j.retake!.estimated,
          j.elapsedSeconds || 0,
          j.started ? Math.ceil((Date.now() - Date.parse(j.started)) / 1000) : 0,
        )
      )
    return total + (j.started ? Math.ceil((Date.parse(j.updated) - Date.parse(j.started)) / 1000) : 0)
  }, 0)
  return {
    remaining: Math.max(0, plan.limit - attempts),
    seconds: Math.max(0, plan.minutes * 60 - used),
    attempts,
  }
}
