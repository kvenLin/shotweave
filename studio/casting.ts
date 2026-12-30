import { cfg, guard, mediaPath, shelf } from './base'
import { bindingOf, linesOf, ordered, refsFor, speakers } from './prep'
import { asset, type Project, type Character, type Shot, type Asset } from './types'
import { transfer } from './characters'
import { requestImage } from './images'

export const globalAccess = (p: Project) => p.id !== 'global' && (p.shareGlobal ?? cfg.shareGlobalByDefault)
const norm = (v: string) => v.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const names = (c: Character) => [c.role, ...(c.aliases || [])]
const labels =
  /^(?:场景|画面|角色|人物|时间|地点|分镜|镜头|动作|台词|对白|音效|字幕|转场|备注|scene|cut|shot)\s*\d*$/i

function indexOf(cast: Character[]) {
  const index = new Map<string, Character[]>()
  for (const c of cast)
    for (const name of new Set(names(c).map(norm))) {
      if (!index.has(name)) index.set(name, [])
      index.get(name)!.push(c)
    }
  return index
}

// Free prose can introduce known names only. Prefer explicit roles and use
// longest matches so a short name does not match inside another character's name.
function scriptRoles(p: Project, shared: Character[], only?: Shot) {
  const index = indexOf([...(p.cast || []), ...shared])
  const entries = new Map<
    string,
    { role: string; shots: Set<string>; speaking: Set<string>; dialogue: boolean }
  >()
  function add(raw: string, shot?: Shot, spoken = false) {
    const role = raw.trim(),
      key = norm(role)
    if (!key || /^角色\s*\d+$/.test(role)) return
    let item = entries.get(key)
    if (!item) {
      item = { role, shots: new Set(), speaking: new Set(), dialogue: false }
      entries.set(key, item)
    }
    if (shot) item.shots.add(shot.id)
    if (spoken) {
      item.dialogue = true
      if (shot) item.speaking.add(shot.id)
    }
  }
  const shots = only ? [only] : p.shots
  for (const s of shots) {
    for (const name of speakers(s)) add(name, s, true)
    for (const name of s.roles || []) add(name, s)
    for (const v of bindingOf(p, s).voices) if (v.audio) add(v.role, s, true)
  }
  if (!only)
    for (const { role, text } of linesOf(p.script)) {
      if (text && role && /^[\p{L}\p{N}·._ -]{1,24}$/u.test(role) && !labels.test(role))
        add(role, undefined, true)
    }
  const keys = [...index.keys()].filter((k) => k.length > 1).sort((a, b) => b.length - a.length)
  if (keys.length) {
    const patterns = keys.map((key) => {
      const literal = key.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')
      return /^[a-z0-9]/.test(key) ? '(?<![a-z0-9])' + literal + '(?![a-z0-9])' : literal
    })
    const re = new RegExp(patterns.join('|'), 'gu')
    const scan = (text: string, shot?: Shot) => {
      for (const m of norm(text).matchAll(re)) {
        const hits = index.get(m[0])!
        const canonical = new Set(hits.map((c) => norm(c.role)))
        const existing = hits
          .flatMap((c) => names(c))
          .map((n) => entries.get(norm(n)))
          .find(Boolean)
        add(canonical.size === 1 ? existing?.role || hits[0].role : m[0], shot)
      }
    }
    if (!only) scan([p.title, p.script || p.idea].join('\n'))
    for (const s of shots) if (!s.roles?.length) scan([s.title, s.description, s.english].join('\n'), s)
  }
  return [...entries.values()]
}

type Slot = 'portrait' | 'voice'
type Source = 'project' | 'global' | 'pending' | 'review' | 'missing' | 'unused' | 'requested' | 'failed'
const keyOf = (slot: Slot) => (slot === 'portrait' ? 'portrait' : 'audio')
const confirmation = (slot: Slot) => (slot === 'portrait' ? 'portraitConfirmed' : 'voiceConfirmed')
const origin = (a: Asset) => a.origin || a.id
function valid(p: Project, a: Asset | undefined, slot: Slot) {
  if (!a || a.kind !== (slot === 'portrait' ? 'image' : 'audio') || a.archived || a.review === 'changes')
    return false
  try {
    mediaPath(p, a.id)
    return true
  } catch {
    return false
  }
}

export function casting(p: Project, only?: Shot) {
  const enabled = globalAccess(p)
  const shared = enabled ? shelf.cast || [] : []
  const globalNames = indexOf(shared),
    localNames = indexOf(p.cast || [])
  const roles = scriptRoles(p, shared, only).map(({ role, shots, speaking, dialogue }) => {
    const local = localNames.get(norm(role)) || []
    const matches = globalNames.get(norm(role)) || []
    const ambiguous = local.length > 1 || matches.length > 1
    const here = local.find((c) => c.role === role) || (local.length === 1 ? local[0] : undefined)
    const there = matches.length === 1 ? matches[0] : undefined
    function source(slot: Slot): Source {
      const k = keyOf(slot),
        flag = confirmation(slot)
      if (here?.[k]) {
        if (!valid(p, asset(p, here[k]!), slot)) return 'review'
        return here[flag] ? 'project' : 'pending'
      }
      if (ambiguous) return 'review'
      if (slot === 'portrait') {
        // Assigned single-shot looks can cover a role without becoming confirmed cast.
        if (
          shots.size &&
          [...shots].every((id) => {
            const s = p.shots.find((v) => v.id === id)
            const pic = s?.motion?.people.find((v) => v.role === role)?.portrait
            return pic && s?.refs.includes(pic) && valid(p, asset(p, pic), 'portrait')
          })
        )
          return 'pending'
        if (
          p.assets.some(
            (a) => a.role === role && a.target === 'portrait' && !a.archived && a.review !== 'changes',
          )
        )
          return 'pending'
        // Only real candidates await approval. A failed request must not trigger a bulk retry.
        const tasks = p.imageTasks?.filter((t) => t.role === role && t.target === 'portrait') || []
        if (tasks.some((t) => t.state === 'pending' || t.state === 'claimed')) return 'requested'
        const latest = tasks.reduce<(typeof tasks)[number] | undefined>(
          (last, t) => (!last || t.updated > last.updated ? t : last),
          undefined,
        )
        if (latest?.state === 'failed') return 'failed'
      }
      if (there?.[k]) {
        const a = asset(shelf, there[k]!)
        if (!a || !valid(shelf, a, slot)) return 'review'
        if (!there[flag]) return 'pending'
        if (p.assets.some((x) => origin(x) === origin(a) && !valid(p, x, slot))) return 'review'
        return 'global'
      }
      if (slot === 'voice') {
        if (!dialogue) return 'unused'
        if (
          p.shots.some(
            (s) => speaking.has(s.id) && bindingOf(p, s).voices.some((v) => v.role === role && v.audio),
          )
        )
          return 'pending'
      }
      if (slot === 'portrait' && /^(旁白|画外音|解说|narrator)$/i.test(role)) return 'unused'
      return 'missing'
    }
    return {
      role,
      projectRole: here?.role,
      globalRole: there?.role,
      portrait: source('portrait'),
      voice: source('voice'),
      shots: [...shots],
      speaking: [...speaking],
      solo: p.shots.filter((s) => speaking.has(s.id) && speakers(s).length === 1).map((s) => s.id),
    }
  })
  const select = (fn: (r: (typeof roles)[number]) => boolean) => roles.filter(fn).map((r) => r.role)
  return {
    globalAvailable: enabled,
    revision: p.rev,
    ...(enabled
      ? {
          libraryRevision: shelf.rev,
          library: shared.map((c) => ({
            role: c.role,
            aliases: c.aliases,
            portrait: !!c.portraitConfirmed && valid(shelf, asset(shelf, c.portrait || ''), 'portrait'),
            voice: !!c.voiceConfirmed && valid(shelf, asset(shelf, c.audio), 'voice'),
          })),
        }
      : {}),
    roles,
    reuse: select((r) => r.portrait === 'global' || r.voice === 'global'),
    failedPortraits: select((r) => r.portrait === 'failed'),
    missingPortraits: select((r) => r.portrait === 'missing'),
    missingVoices: select((r) => r.voice === 'missing'),
    needsReview: select((r) => [r.portrait, r.voice].some((s) => s === 'pending' || s === 'review')),
  }
}
export type Casting = ReturnType<typeof casting>

export function preparePortraits(p: Project, note: string) {
  const plan = casting(p)
  return plan.missingPortraits.map((role) => {
    if (!p.cast?.some((c) => c.role === role)) {
      guard((p.cast?.length || 0) < 80, '角色表已满')
      ;(p.cast ??= []).push({ role, audio: '' })
    }
    const shots = plan.roles.find((r) => r.role === role)!.shots
    const scene = p.shots
      .filter((s) => shots.includes(s.id))
      .slice(0, 2)
      .map((s) => s.description || s.english || s.title)
      .filter(Boolean)
      .join(' / ')
    const brief = [note, scene && '相关分镜\n' + scene.slice(0, 600)].filter(Boolean).join('\n')
    return { role, task: requestImage(p, { role, target: 'portrait', note: brief }) }
  })
}

// Copy confirmed fields independently. All IDs bound to a shot must belong to its project.
export async function reuseCast(p: Project, bind: boolean, copied: string[]) {
  const plan = casting(p)
  const library = shelf
  const imported: string[] = [],
    bound: string[] = [],
    skipped: string[] = []
  for (const match of plan.roles) {
    if (!plan.reuse.includes(match.role)) continue
    const source = library.cast?.find((c) => c.role === match.globalRole)
    guard(source, '全局角色已变化，请重新匹配')
    let c = p.cast?.find((v) => v.role === (match.projectRole || match.role))
    if (!c) {
      if ((p.cast?.length || 0) >= 80) {
        skipped.push(match.role)
        continue
      }
      c = { role: match.role, audio: '', description: source.description }
      ;(p.cast ??= []).push(c)
    }
    for (const slot of ['portrait', 'voice'] as const) {
      if (match[slot] !== 'global') continue
      const key = keyOf(slot),
        flag = confirmation(slot)
      if (c[key]) continue
      guard(source[flag] && source[key], '此项已撤销确认')
      const result = await transfer(library, p, { asset: source[key] }, copied)
      guard(result.asset, '未能复制角色素材')
      c[key] = result.asset.id
      c[flag] = true
      imported.push(c.role + (slot === 'portrait' ? ' · 定妆照' : ' · 音色'))
    }
  }
  if (bind)
    for (const s of p.shots) {
      if (
        s.mode === 'frames' ||
        (s.mode === 'text' && s.modeSource === 'manual') ||
        s.take ||
        s.takes.length ||
        s.review !== 'pending' ||
        s.prompt ||
        (!s.binding && s.refs.length)
      )
        continue
      const b = structuredClone(ordered(s, bindingOf(p, s)))
      const used = new Set(refsFor('reference', b))
      const roles = new Set(s.roles || [])
      const before = used.size
      for (const m of plan.roles.filter((r) => r.shots.includes(s.id))) {
        const c = p.cast?.find((x) => x.role === (m.projectRole || m.role))
        if (!c) continue
        if ((m.portrait === 'global' || m.portrait === 'project') && c.portrait && !used.has(c.portrait)) {
          b.extras.push(c.portrait)
          used.add(c.portrait)
          if (!m.speaking.includes(s.id)) roles.add(c.role)
        }
        const voice = b.voices.find((v) => v.role === m.role)
        if (
          (m.voice === 'global' || m.voice === 'project') &&
          voice &&
          !voice.audio &&
          c.audio &&
          !used.has(c.audio)
        ) {
          voice.audio = c.audio
          used.add(c.audio)
        }
      }
      if (used.size === before) continue
      if (used.size > 9 || b.voices.length > 9 || roles.size > 20) {
        skipped.push(s.id)
        continue
      }
      s.binding = b
      if (roles.size) s.roles = [...roles]
      s.mode = 'reference'
      s.refs = refsFor(s.mode, b)
      bound.push(s.id)
    }
  return { imported, bound, skipped }
}
