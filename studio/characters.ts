import fs from 'node:fs'
import path from 'node:path'
import { dirOf, ensure, guard, id, mediaPath, now } from './base'
import { asset, type Asset, type Character, type Project } from './types'

function check(p: Project, c: Character) {
  for (const [kind, uid] of [
    ['image', c.portrait],
    ['audio', c.audio],
  ] as const) {
    if (!uid) continue
    const a = asset(p, uid)
    const confirmed = kind === 'image' ? c.portraitConfirmed : c.voiceConfirmed
    guard(
      a?.kind === kind && !a.archived && (!confirmed || a.review !== 'changes'),
      kind === 'image' ? '请选择可用的定妆照' : '请选择可用的音频',
    )
  }
  guard(!c.portraitConfirmed || c.portrait, '请先选择定妆照')
  guard(!c.voiceConfirmed || c.audio, '请先选择音色')
}

// Only the human UI can change a confirmed pairing. Older voice-only clients preserve portraits.
export function setCast(p: Project, entries: Character[], human: boolean) {
  const old = p.cast || []
  guard(new Set(entries.map((c) => c.role)).size === entries.length, '角色名不能重复')
  if (!human)
    for (const c of old) {
      const next = entries.find((n) => n.role === c.role)
      if (c.voiceConfirmed) guard(next?.audio === c.audio, '不能替换或移除已确认的音色')
      if (c.portraitConfirmed)
        guard(next && (next.portrait ?? c.portrait) === c.portrait, '不能替换或移除已确认的定妆照')
    }
  for (const task of p.imageTasks || [])
    if (task.role && ['pending', 'claimed'].includes(task.state) && old.some((c) => c.role === task.role))
      guard(
        entries.some((c) => c.role === task.role),
        '该角色有生图任务，请先处理或取消',
      )
  p.cast = entries.map((entry) => {
    const previous = old.find((c) => c.role === entry.role)
    const next = human ? entry : { ...previous, ...entry }
    check(p, next)
    return next
  })
}

export function unconfirm(p: Project, uid: string) {
  for (const c of p.cast || []) {
    if (c.portrait === uid) c.portraitConfirmed = false
    if (c.audio === uid) c.voiceConfirmed = false
  }
}

// Assets are immutable files. Copy the original and preview into the destination with new IDs,
// excluding source project paths, comments, generation prompts and the rest of the project.
export async function transfer(
  from: Project,
  to: Project,
  options: { asset?: string; role?: string; asRole?: string },
  copied?: string[],
) {
  const { asset: uid, role, asRole } = options
  guard(!!uid !== !!role, '请选择一份素材或一个角色')
  const copy = async (aId: string) => {
    const a = asset(from, aId)
    guard(a && !a.archived && a.review !== 'changes', '源素材不可用')
    const origin = a.origin || a.id
    const found = to.assets.find((x) => (x.origin || x.id) === origin && !x.archived)
    if (found) {
      guard(found.review !== 'changes', '目标库的同一素材已退回，请先核对')
      mediaPath(to, found.id)
      return found
    }
    const key = id()
    const copyFile = async (thumb: boolean) => {
      const src = mediaPath(from, a.id, thumb)
      const folder = thumb ? 'thumb' : 'media'
      const rel = folder + '/' + key + path.extname(src)
      ensure(path.join(dirOf(to.id), folder))
      const destination = path.join(dirOf(to.id), rel)
      await fs.promises.copyFile(src, destination, fs.constants.COPYFILE_EXCL)
      copied?.push(destination)
      return rel
    }
    const added: Asset = {
      id: key,
      origin,
      kind: a.kind,
      name: a.name,
      width: a.width,
      height: a.height,
      duration: a.duration,
      file: await copyFile(false),
      thumbnail: a.thumbnail ? await copyFile(true) : '',
      review: 'pending',
      note: '',
      created: now(),
    }
    to.assets.unshift(added)
    return added
  }
  if (uid) return { asset: await copy(uid) }
  const entry = from.cast?.find((c) => c.role === role)
  guard(entry, '未找到角色')
  const name = asRole || entry.role
  guard(!to.cast?.some((c) => c.role === name), '已有同名角色，请另取名称')
  guard((to.cast?.length || 0) < 80, '角色表已满')
  const next = {
    ...entry,
    role: name,
    audio: entry.audio ? (await copy(entry.audio)).id : '',
    portrait: entry.portrait ? (await copy(entry.portrait)).id : '',
  }
  check(to, next)
  ;(to.cast ??= []).push(next)
  return { character: next }
}
