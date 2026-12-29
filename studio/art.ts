import { createHash } from 'node:crypto'
import { guard, id, now, shelf, workspace } from './base'
import { asset, type Project, type Shot } from './types'
import { castFor, bindingOf } from './prep'
import {
  presetsArt,
  artWarnings,
  stylePrompt,
  shotArtText,
  type ArtProfile,
  type Finding,
  type Staging,
  type ArtReview,
} from './art-model'

type Setup = {
  style?: ArtProfile
  preset?: keyof typeof presetsArt
  libraryStyle?: string
  libraryRevision?: number
  shot?: string
  staging?: Staging
}
const stamp = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export function configureArt(p: Project, a: Setup, shared: boolean) {
  const choices = [a.style, a.preset, a.libraryStyle].filter(Boolean)
  guard(choices.length <= 1 && (choices.length || a.staging), '选择一种美术方向或指定分镜调度')
  let style = a.style ?? (a.preset ? presetsArt[a.preset] : undefined)
  if (a.libraryStyle) {
    guard(shared, '本项目没有个人风格库权限')
    guard(a.libraryRevision === shelf.rev, '风格库已更新，请刷新')
    style = shelf.artStyles?.find((s) => s.id === a.libraryStyle)?.style
    guard(style, '此风格已移除')
  }
  if (style) {
    const previous = p.art
    p.art = {
      style: structuredClone(style),
      autoCheck: previous?.autoCheck ?? false,
      retries: previous?.retries ?? 0,
      reviews: previous?.reviews ?? [],
    }
  }
  guard(p.art, '请先设置全片美术方向')
  guard(!!a.shot === !!a.staging, '分镜调度必须同时指定镜头')
  if (a.shot && a.staging) {
    const s = p.shots.find((x) => x.id === a.shot)
    guard(s, '指定分镜不存在')
    const combined = { ...s.art, ...a.staging }
    s.art = Object.values(combined).some(Boolean) ? combined : undefined
  }
}
export function libraryChange(p: Project, a: { style?: ArtProfile; remove?: string; replace?: string }) {
  const list = p.artStyles || []
  guard(!!a.style !== !!a.remove && !(a.remove && a.replace), '每次只管理一项风格')
  const target = a.remove || a.replace
  if (target)
    guard(
      list.some((s) => s.id === target),
      '风格已移除，请刷新',
    )
  const rest = list.filter((s) => s.id !== target)
  if (a.style) {
    const key = (s: string) => s.trim().normalize('NFKC').toLowerCase()
    guard(!rest.some((s) => key(s.style.name) === key(a.style!.name)), '该名称已存在，请改名或选择更新')
    guard(rest.length < 100, '最多保留 100 份个人风格')
    rest.unshift({ id: a.replace || id(), at: now(), style: structuredClone(a.style) })
  }
  p.artStyles = rest
}
export type ArtTarget = { asset: string; shot?: string }
export function frameInputs(p: Project, x: ArtTarget) {
  const target = asset(p, x.asset)
  guard(p.art && target?.kind === 'image' && !target.archived, '请先启用美术指导并指定有效的项目图片')
  const s = p.shots.find((s) => s.id === x.shot)
  guard(!x.shot || s, '分镜已移除')
  const t = p.imageTasks?.find((t) => t.result === x.asset)
  const binding = s && bindingOf(p, s)
  const pin = s?.tuning?.pins?.find((p) => p.image === x.asset)
  const identity = castFor(p, s).find((c) => c.portrait?.id === x.asset)
  const purpose =
    binding?.first === x.asset
      ? 'first'
      : binding?.last === x.asset
        ? 'last'
        : pin
          ? 'keyframe'
          : identity
            ? 'portrait'
            : t?.target || 'reference'
  const people = castFor(p, s).filter((c) =>
    purpose === 'portrait' ? c.role === (identity?.role || t?.role) : s || c.role === t?.role,
  )
  const matches = people.flatMap((c) =>
    c.portrait && c.portrait.id !== x.asset ? [{ role: c.role, id: c.portrait.id }] : [],
  )
  const refs = matches.slice(0, 4)
  const plan = {
    style: p.art.style,
    ratio: p.ratio,
    look: p.look,
    shot: s && {
      id: s.id,
      title: s.title,
      style: s.style,
      roles: s.roles,
      action: s.description,
      english: s.english,
      notes: s.notes,
      staging: s.art,
      acting: s.acting,
      dialogue: s.dialogue,
      prompt: s.prompt,
    },
    target: { id: target.id, purpose, pin, note: t?.note, role: identity?.role || t?.role },
    subjects: people.map((c) => ({ role: c.role, description: c.description, identity: c.portrait?.id })),
    references: refs,
    missingComparisons: matches.length - refs.length,
  }
  const fingerprint = stamp(plan)
  return { plan, refs, fingerprint }
}
export function artEntry(p: Project, x: ArtTarget) {
  let fingerprint = ''
  try {
    fingerprint = frameInputs(p, x).fingerprint
  } catch {
    return { ...x, status: 'missing' as const, review: undefined }
  }
  const review = p.art?.reviews.find((row) => row.fingerprint === fingerprint)
  return { ...x, status: review?.verdict ?? ('pending' as const), review }
}
export function artBindings(p: Project, s: Shot) {
  if (!p.art) return []
  return [...new Set([...s.refs, ...(s.tuning?.pins ?? []).map((pin) => pin.image)])]
    .filter((uid) => asset(p, uid)?.kind === 'image')
    .map((uid) => artEntry(p, { asset: uid, shot: s.id }))
}
const statusText = {
  missing: '图片不可用',
  pending: '等待看图',
  pass: '已检查',
  uncertain: '需人工复看',
  fix: '需修正',
}
export function artHolds(p: Project) {
  const holds = new Map<string, string>()
  if (!p.art) return holds
  for (const [i, s] of p.shots.entries()) {
    const block = artBindings(p, s).find((x) => x.status !== 'pass')
    if (block)
      holds.set(
        s.id,
        '美术检查 · 镜头 ' +
          (i + 1) +
          ' ' +
          statusText[block.status] +
          ' · ' +
          (asset(p, block.asset)?.name || '图片'),
      )
  }
  return holds
}
export function artOverview(p: Project, shared: boolean, shot?: string) {
  guard(!shot || p.shots.some((s) => s.id === shot), '镜头不存在')
  const shots = p.shots.filter((s) => !shot || s.id === shot)
  return {
    project: p.id,
    revision: p.rev,
    mode: p.workflow?.mode ?? 'collaborative',
    style: p.art?.style,
    autoCheck: p.art?.autoCheck ?? false,
    retries: p.art?.retries ?? 0,
    shared,
    libraryRevision: shared ? shelf.rev : undefined,
    library: shared ? shelf.artStyles || [] : [],
    presets: presetsArt,
    shots: shots.map((s) => ({
      shot: s.id,
      title: s.title,
      staging: s.art,
      warnings: artWarnings(p, s),
      checks: artBindings(p, s),
    })),
    candidates: p.art
      ? p.imageTasks
          ?.filter((t) => t.result && (!shot || t.shot === shot) && !asset(p, t.result)?.archived)
          .map((t) => ({ ...artEntry(p, { shot: t.shot, asset: t.result! }), attempt: t.artAttempt || 0 })) ||
        []
      : [],
    recent: p.art?.reviews.filter((r) => !shot || r.shot === shot).slice(0, 12) || [],
  }
}

export function recordFinding(
  p: Project,
  x: ArtTarget,
  finding: Finding,
  fingerprint: string,
  actor: ArtReview['actor'],
) {
  const { plan, fingerprint: live } = frameInputs(p, x)
  guard(fingerprint === live, '图片、风格或分镜已变化，请重新看图')
  guard(
    actor === 'human' || !(finding.verdict === 'pass' && plan.missingComparisons),
    '身份对照超过四人，请人工复看',
  )
  const row: ArtReview = { asset: x.asset, shot: x.shot, at: now(), actor, fingerprint, ...finding }
  const reviews = p.art!.reviews
  reviews.unshift(row)
  // Keep all current decisions, trim only superseded history.
  if (reviews.length > 240) {
    const seen = new Set<string>()
    p.art!.reviews = reviews.filter((r, i) => {
      const key = r.asset + ':' + (r.shot || '')
      const keep = i < 120 || !seen.has(key)
      seen.add(key)
      return keep
    })
  }
  return row
}
// Ephemeral receipts prove the caller obtained the exact pixels and references.
// Neither the image data nor the receipt crosses to another project or console.
const tickets = new Map<string, { fingerprint: string; space: string; pid: string; until: number }>()
export function issueTicket(p: Project, fingerprint: string) {
  const ticket = id()
  for (const [k, r] of tickets) if (r.until < Date.now() || tickets.size >= 256) tickets.delete(k)
  tickets.set(ticket, { fingerprint, space: workspace(), pid: p.id, until: Date.now() + 20 * 60_000 })
  return ticket
}
export function recordTicket(p: Project, x: ArtTarget, ticket: string, finding: Finding) {
  const receipt = tickets.get(ticket)
  guard(
    receipt && receipt.pid === p.id && receipt.space === workspace() && receipt.until > Date.now(),
    '请在本控制台重新 inspect_art 查看实际图片',
  )
  const r = recordFinding(p, x, finding, receipt.fingerprint, 'agent')
  tickets.delete(ticket)
  return r
}
export function reviewBrief(p: Project, s?: Shot) {
  return p.art
    ? [stylePrompt(p.art.style), p.art.style.video && 'H3 全片风格 · ' + p.art.style.video, shotArtText(s)]
        .filter(Boolean)
        .join('\n')
    : ''
}
