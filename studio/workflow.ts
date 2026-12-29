import { artHolds, reviewBrief } from './art'
import { createHash } from 'node:crypto'
import { guard, now, jobs } from './base'
import { asset, blocks, type Project, type Job, type Review } from './types'
import {
  checkpoints,
  defaultFlow,
  enabled,
  modes,
  type Anchor,
  type FlowSettings,
  type Gate,
  type ReviewItem,
  type Workflow,
} from './workflow-model'

const hash = (content: unknown) => createHash('sha256').update(JSON.stringify(content)).digest('hex')
const gates = Object.keys(checkpoints) as Gate[]
const settings = (w: FlowSettings): FlowSettings => ({
  mode: w.mode,
  suspended: w.suspended ?? false,
  checkpoints: w.checkpoints,
  brief: w.brief,
  pilots: w.pilots,
  milestones: w.milestones,
})
function record(w: Workflow, detail: string) {
  w.history.unshift({ at: now(), detail })
  w.history.length = Math.min(60, w.history.length)
}
function apply(w: Workflow, next: FlowSettings) {
  Object.assign(w, next)
  delete w.proposal
  record(w, '更新制作要求 · ' + modes[w.mode])
}
export function configureWorkflow(
  p: Project,
  input: Partial<FlowSettings>,
  agent: boolean,
  creating = false,
) {
  const w = (p.workflow ??= defaultFlow())
  const next: FlowSettings = {
    mode: input.mode ?? w.mode,
    suspended: input.suspended ?? w.suspended ?? false,
    checkpoints: { ...(input.mode ? {} : w.checkpoints), ...input.checkpoints },
    pilots: input.pilots ?? w.pilots.filter((id) => p.shots.some((s) => s.id === id)),
    milestones: input.milestones ?? w.milestones,
    brief: input.brief ?? w.brief,
  }
  guard(
    new Set(next.pilots).size === next.pilots.length &&
      next.pilots.every((id) => p.shots.some((s) => s.id === id)),
    '请指定本项目内不同的试拍镜头',
  )
  guard(
    new Set(next.milestones.map((m) => m.title)).size === next.milestones.length,
    '自定义审核节点不能重名',
  )
  const relax =
    (w.suspended && !next.suspended) ||
    gates.some((g) => enabled(w, g) && !enabled(next, g)) ||
    (enabled(w, 'pilot') &&
      hash(w.pilots) !== hash(next.pilots) &&
      (p.shots.some((s) => s.take) ||
        jobs.some((j) => j.project === p.id && j.state === 'queued' && j.shot))) ||
    w.milestones.some((old) => !next.milestones.some((m) => hash(old) === hash(m)))
  if (agent && !creating && relax) {
    w.proposal = next
    record(w, '有一份制作设置变更等待采纳')
    return
  }
  apply(w, next)
}
export function decideWorkflow(p: Project, accept: boolean) {
  const w = p.workflow
  guard(w?.proposal, '没有待确认的设置')
  if (accept) {
    guard(
      w.proposal.pilots.every((id) => p.shots.some((s) => s.id === id)),
      '试拍镜头已变更，请重新设置',
    )
    apply(w, w.proposal)
  } else {
    delete w.proposal
    record(w, '已保留原制作设置')
  }
}
type Row = ReviewItem & { digest: string }
// The digest is scoped to the material being reviewed. A progress update, queue tick,
// or a new take elsewhere must never approve a changed input or revoke unrelated work.
export function audioRequest(j: Job) {
  return (
    (j.action === 'sound' && !j.recipe?.submitted) ||
    (j.action === 'music' && !['analyze', 'draft'].includes(j.music?.operation || ''))
  )
}
// Persist the reviewed inputs, not the mutable job status or review flags.
// A previously parked render must never silently run with an edited shot.
export function shootKey(p: Project, id: string) {
  const s = p.shots.find((s) => s.id === id)
  if (!s) return ''
  return hash([
    p.script,
    ...(p.art ? [p.art.style, s.art] : []),
    p.look,
    p.ratio,
    p.music,
    p.mv?.guide,
    p.cast?.map((c) => [c.role, c.description, c.portrait, c.audio]),
    s.title,
    s.description,
    s.english,
    s.dialogue,
    s.seconds,
    s.notes,
    s.acting,
    s.mode,
    s.refs,
    s.binding,
    s.roles,
    s.prompt,
    s.model,
    s.seed,
    s.steps,
    s.style,
    s.tuning,
    s.motion,
    s.mv,
  ])
}
export function workflowView(p: Project, queue: Job[] = jobs) {
  const w = p.workflow ?? defaultFlow()
  const rows: Row[] = []
  const add = (
    key: string,
    gate: ReviewItem['gate'],
    before: Anchor,
    title: string,
    detail: string,
    content: unknown,
    options: Partial<ReviewItem> = {},
  ) => {
    const digest = hash(content)
    const old = w.decisions[key]
    const saved = old?.digest === digest ? old : undefined
    const row: Row = {
      key,
      gate,
      before,
      title,
      detail,
      digest,
      assets: [],
      required: true,
      state: saved?.decision ?? 'pending',
      note: saved?.note ?? '',
      ...options,
    }
    rows.push(row)
  }
  const script = [p.idea, p.script, p.look, p.ratio]
  const board = p.shots.map((s) => [
    s.id,
    s.title,
    s.description,
    s.english,
    s.dialogue,
    s.seconds,
    s.style,
    s.notes,
    s.acting,
    ...(p.art ? [s.art] : []),
    s.roles,
    s.prompt,
  ])
  const cast = (p.cast ?? []).map((c) => [c.role, c.description, c.portrait, c.audio])
  const tracks = [
    ...new Set(
      [p.music, ...(p.mv?.tracks ?? []).filter((t) => !t.muted && t.gain > 0).map((t) => t.asset)].filter(
        Boolean,
      ),
    ),
  ]
  const chosen = w.pilots.filter((id) => p.shots.some((s) => s.id === id))
  const pilots = chosen.length ? chosen : p.shots.slice(0, 1).map((s) => s.id)
  const on = (g: Gate) => enabled(w, g)
  add('script', 'script', 'images', checkpoints.script, p.script || p.idea || p.title, script, {
    state: p.scriptReview,
    note: p.scriptNote,
    required: on('script') && !!(p.script || p.idea || p.look),
  })
  if (on('art') && p.art) add('art', 'art', 'images', checkpoints.art, reviewBrief(p), p.art.style)
  if (on('cast'))
    for (const [i, c] of (p.cast ?? []).entries()) {
      const media = [c.portrait, c.audio].filter((id): id is string => !!id)
      const ready = media.length > 0 && (!c.portrait || c.portraitConfirmed) && (!c.audio || c.voiceConfirmed)
      const missing = media.some((id) => !asset(p, id) || asset(p, id)?.archived)
      const changed = media.some((id) => asset(p, id)?.review === 'changes')
      add(
        'cast:' + c.role,
        'cast',
        'video',
        c.role,
        c.description || (!media.length ? '仅审核当前角色设定，未绑定定妆或音色' : '核对定妆与音色'),
        cast[i],
        {
          assets: media,
          ...(missing
            ? { state: 'missing' as const }
            : changed
              ? { state: 'changes' as const }
              : ready
                ? { state: 'approved' as const }
                : media.length
                  ? { state: 'pending' as const }
                  : {}),
        },
      )
    }
  for (const id of tracks) {
    const a = asset(p, id)
    add('music:' + id, 'music', 'video', a?.name || '缺失音轨', id === p.music ? '主音乐' : '附加音轨', id, {
      assets: [id],
      state: a?.kind === 'audio' && !a.archived ? a.review : 'missing',
      note: a?.note || '',
      required: on('music'),
    })
  }
  if (on('board') && board.length)
    add('board', 'board', 'video', checkpoints.board, board.length + ' 个镜头，核对顺序、时长、动作与对白', [
      script,
      board,
    ])
  if (on('frames'))
    for (const [i, s] of p.shots.entries()) {
      const refs = [...new Set([...s.refs, ...(s.tuning?.pins ?? []).map((pin) => pin.image)])].filter(
        (id) => asset(p, id)?.kind === 'image',
      )
      if (!refs.length) continue
      const state = refs.some((id) => asset(p, id)?.archived)
        ? 'missing'
        : refs.some((id) => asset(p, id)?.review === 'changes')
          ? 'changes'
          : refs.some((id) => asset(p, id)?.review !== 'approved')
            ? 'pending'
            : undefined
      add(
        'frames:' + s.id,
        'frames',
        'video',
        '镜头 ' + (i + 1) + ' · ' + s.title,
        '核对本镜参考图',
        [s.id, refs, s.mode, s.binding],
        { shot: s.id, assets: refs, ...(state ? { state } : {}) },
      )
    }
  for (const [i, s] of p.shots.entries()) {
    const a = asset(p, s.take)
    const pilot = on('pilot') && pilots.includes(s.id)
    const state =
      !a ||
      a.archived ||
      a.kind !== 'video' ||
      s.trimOut - s.trimIn < 1 / 24 - 0.00001 ||
      s.trimOut > a.duration + 0.022
        ? 'missing'
        : s.review === 'changes' || a.review === 'changes'
          ? 'changes'
          : s.review === 'approved' && a.review === 'approved'
            ? 'approved'
            : 'pending'
    add(
      'shot:' + s.id,
      pilot ? 'pilot' : 'shots',
      'batch',
      '镜头 ' + (i + 1) + ' · ' + s.title,
      a ? '选片 ' + s.trimIn.toFixed(2) + ' – ' + s.trimOut.toFixed(2) + ' 秒' : '等待生成或选片',
      [s.id, s.take, s.trimIn, s.trimOut, s.volume],
      {
        state,
        note: s.feedback || a?.note || '',
        assets: a ? [a.id] : [],
        shot: s.id,
        pilot,
        required: pilot || on('shots'),
      },
    )
  }
  for (const m of w.milestones) {
    if (m.before === 'audio') {
      for (const j of queue) {
        if (j.project !== p.id || j.state !== 'queued' || !audioRequest(j)) continue
        const a = j.recipe.relyric ?? j.recipe.brief ?? j.recipe
        const copy = [
          m.detail,
          j.title,
          a.caption,
          a.lyrics,
          j.music?.operation === 'auto'
            ? '该任务将自动填词并演唱。需要先审新词时，请取消任务并使用仅填词。'
            : '',
        ]
          .filter(Boolean)
          .join('\n')
        add('audio:' + j.id + ':' + m.title, 'custom', 'audio', m.title, copy, [m, j.id, copy], { job: j.id })
      }
      continue
    }
    const content: unknown[] = [m, script]
    if (m.before !== 'images') content.push(board, cast, tracks)
    if (m.before === 'batch')
      content.push(p.shots.filter((s) => pilots.includes(s.id)).map((s) => [s.id, s.take]))
    if (m.before === 'export') content.push(p.shots.map((s) => [s.id, s.take, s.trimIn, s.trimOut, s.volume]))
    const missing =
      m.before === 'export'
        ? !board.length || p.shots.some((s) => !s.take)
        : m.before === 'batch' && p.shots.some((s) => pilots.includes(s.id) && !s.take)
    add(
      'custom:' + m.title,
      'custom',
      m.before,
      m.title,
      m.detail || '请核对该节点的要求',
      content,
      missing ? { state: 'missing' } : {},
    )
  }
  const artWait = artHolds(p)
  const pending = rows.filter((r) => r.state !== 'approved')
  const batchGate = on('pilot') || w.milestones.some((m) => m.before === 'batch')
  const order = batchGate
    ? [...p.shots.filter((s) => pilots.includes(s.id)), ...p.shots.filter((s) => !pilots.includes(s.id))]
    : p.shots
  const ranks = new Map(order.map((s, i) => [s.id, i]))
  function waitFor(before: 'images' | 'video' | 'audio', shot?: string) {
    if (w.suspended) return '本项目已暂停'
    const pilot = batchGate && !!shot && pilots.includes(shot)
    const index = shot ? (ranks.get(shot) ?? -1) : -1
    const item = pending.find((r) => {
      if (!r.required || r.before === 'export') return false
      if (before === 'audio' || r.before === 'audio')
        return before === 'audio' && r.before === 'audio' && r.job === shot
      if (r.before === 'images') return true
      if (before === 'images') return false
      if (r.before === 'video') return !r.shot || r.shot === shot
      if (r.gate === 'custom') return !pilot
      if (!r.shot || r.shot === shot) return false
      if (r.pilot && !pilot) return true
      return on('shots') && (ranks.get(r.shot) ?? -1) < index
    })
    if (
      before === 'video' &&
      shot &&
      artWait.has(shot) &&
      (!item || item.before === 'batch' || item.gate === 'frames')
    )
      return artWait.get(shot)!
    if (!item) return ''
    return (
      (item.state === 'changes' ? '退回修改 · ' : item.state === 'missing' ? '等待选片 · ' : '待审核 · ') +
      item.title
    )
  }
  const blockers = [
    ...blocks(p),
    ...artWait.values(),
    ...pending
      .filter((r) => r.required && ['custom', 'art', 'cast', 'board', 'frames'].includes(r.gate))
      .map((r) => '待审核 · ' + r.title),
  ]
  const next =
    pending.find((r) => r.required && r.state !== 'missing' && r.before !== 'export') ??
    pending.find((r) => r.pilot) ??
    pending.find((r) => r.required) ??
    pending[0]
  const visible = rows.map(({ digest, ...r }) => r)
  const summary = {
    ...settings(w),
    enabled: Object.fromEntries(gates.map((g) => [g, on(g)])) as Record<Gate, boolean>,
    project: p.id,
    revision: p.rev,
    selectionId: hash(rows.map((r) => [r.key, r.digest, r.state])).slice(0, 16),
    pilotShots: pilots,
    proposal: w.proposal,
    history: w.history.slice(0, 12),
    items: visible,
    artWait: Object.fromEntries(artWait),
    blockers,
    next: w.suspended
      ? '本项目已暂停'
      : artWait.size &&
          (!next || next.before === 'batch' || next.before === 'export' || next.gate === 'frames')
        ? [...artWait.values()][0]
        : next
          ? (next.state === 'missing'
              ? next.pilot
                ? '等待试拍 · '
                : '等待选片 · '
              : next.state === 'changes'
                ? '退回修改 · '
                : '待审核 · ') + next.title
          : blockers[0] || '审核完成，可明确发起导出',
    pendingCount: pending.filter((r) => r.state !== 'missing').length,
  }
  return { rows, waitFor, summary }
}

export function reviewWorkflow(p: Project, keys: string[], decision: Review, note: string) {
  guard(new Set(keys).size === keys.length, '审核项不能重复')
  guard(decision !== 'changes' || note.trim(), '退回时请写明需要修改的内容')
  const { rows } = workflowView(p)
  const selection = keys.map((k) => {
    const r = rows.find((x) => x.key === k)
    guard(r && r.state !== 'missing', '存在未就绪或已变化的审核项，请刷新')
    return r
  })
  const w = (p.workflow ??= defaultFlow())
  const at = now()
  for (const r of selection) {
    w.decisions[r.key] = { at, decision, note, digest: r.digest }
    if (r.gate === 'script') {
      p.scriptReview = decision
      p.scriptNote = note
    }
    if (r.gate === 'cast') {
      const c = p.cast!.find((c) => c.role === r.title)!
      if (c.portrait) c.portraitConfirmed = decision === 'approved'
      if (c.audio) c.voiceConfirmed = decision === 'approved'
    }
    if (r.gate === 'pilot' || r.gate === 'shots') {
      const s = p.shots.find((s) => s.id === r.shot)!
      s.review = decision
      s.feedback = note
    }
    for (const id of r.assets) {
      const a = asset(p, id)
      guard(a && !a.archived, '素材已变化，请重新检查')
      a.review = decision
      a.note = note
      if (decision !== 'approved') {
        for (const c of p.cast || []) {
          if (c.audio === id) c.voiceConfirmed = false
          if (c.portrait === id) c.portraitConfirmed = false
        }
        for (const s of p.shots) if (s.take === id && s.id !== r.shot) s.review = 'pending'
      }
    }
  }
  record(
    w,
    { approved: '通过', changes: '退回', pending: '撤回审核' }[decision] +
      ' ' +
      selection.length +
      ' 项 · ' +
      selection
        .slice(0, 3)
        .map((r) => r.title)
        .join('、') +
      (note ? ' · ' + note : ''),
  )
}
