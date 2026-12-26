import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import { audit, dirOf, fileOf, guard, home, jobs, now, projects, save } from './base'
import type { uiOnly } from './contracts'
import { directoryKey } from './lease'
import { checkedJobCaches, checkedSelection, stageRemoval } from './project-manager'
import { listeners, pending } from './queue'
import { retainedTakes } from './take-usage'
import { takeNumber, type Asset, type Entry, type Job, type Project } from './types'

function usesTake(job: Job, shot: string, removing: Set<string>) {
  if (!pending(job)) return false
  // Export and transition jobs require the exact project revision. Other shots
  // may continue rendering unless they actually depend on one of these takes.
  if (job.shot === shot || job.action === 'export' || job.action === 'repair') return true
  const r = job.recipe
  return (
    [r?.take, r?.pose?.take, r?.continuity?.take, r?.framePlan?.control?.asset, job.enhancement?.take].some(
      (v) => removing.has(v),
    ) || r?.refs?.some((ref: { asset: string }) => removing.has(ref.asset))
  )
}

// Only unlink project copies produced by ingest(). A missing file may be
// removed from the index, but never trust a redirected directory or filename.
function mediaFiles(p: Project, item: Asset, shared: Set<string>) {
  const root = dirOf(p.id)
  const paths: string[] = []
  for (const [folder, rel] of [
    ['media', item.file],
    ['thumb', item.thumbnail],
    ['latent', item.generation?.latent ? 'latent/' + item.id + '.safetensors' : ''],
  ]) {
    if (!rel) continue
    const key = rel.replaceAll('\\', '/')
    const ext = path.posix.extname(key)
    guard(
      key === folder + '/' + item.id + ext &&
        (folder === 'latent'
          ? ext === '.safetensors'
          : folder === 'thumb'
            ? ext === '.jpg'
            : ['.mp4', '.webm', '.mov'].includes(ext)),
      '视频或缩略图路径异常，已停止删除',
    )
    const dir = path.join(root, folder)
    if (!fs.existsSync(dir)) continue
    guard(
      fs.lstatSync(dir).isDirectory() && path.dirname(directoryKey(dir)) === directoryKey(root),
      '媒体目录已重定向，已停止删除',
    )
    const file = path.join(root, key)
    if (!fs.existsSync(file)) continue
    guard(
      fs.lstatSync(file).isFile() && path.dirname(directoryKey(file)) === directoryKey(dir),
      '媒体文件已重定向，已停止删除',
    )
    if (!shared.has(directoryKey(file))) paths.push(file)
  }
  return paths
}

export function deleteTakes(a: z.infer<typeof uiOnly.delete_takes>) {
  const p = checkedSelection(a)
  const shot = p.shots.find((s) => s.id === a.shot)
  guard(shot, '目标分镜不存在')
  const removing = new Set(a.takes)
  const candidates = new Set(shot.takes)
  const byId = new Map(p.assets.map((v) => [v.id, v]))
  guard(
    removing.size === a.takes.length &&
      a.takes.every((id) => candidates.has(id) && byId.get(id)?.kind === 'video'),
    '请选择本分镜现有的视频版本，不得重复选择',
  )
  const clear = removing.has(shot.take)
  guard((clear ? shot.take : undefined) === a.clearCurrent, '当前选片已变化，请重新确认是否清空本镜选片')
  guard(
    !jobs.some((j) => j.project === p.id && usesTake(j, shot.id, removing)),
    '分镜或相关任务正在排队或执行，完成后再清理',
  )

  const keep = retainedTakes(p, shot, a.takes)
  const erase = new Set(a.takes.filter((v) => !keep.has(v)))
  const next = structuredClone(p)
  const s = next.shots.find((v) => v.id === a.shot)!
  s.lastTakeNumber ??= s.takes.length
  s.takeNumbers ??= Object.fromEntries(s.takes.map((id, i) => [id, s.takes.length - i]))
  s.takes = s.takes.filter((v) => !removing.has(v))
  for (const id of removing) {
    delete s.takeNumbers[id]
    delete s.takeReviews?.[id]
    delete s.savedCuts?.[id]
  }
  if (clear) {
    s.take = ''
    s.trimIn = s.trimOut = 0
    s.volume = 1
    s.review = 'pending'
  }
  next.assets = next.assets.filter((item) => !erase.has(item.id))
  next.rev++
  next.updated = now()

  // Protect legacy duplicate paths even when two records have different IDs.
  const shared = new Set<string>()
  for (const item of next.assets) {
    for (const rel of [item.file, item.thumbnail]) {
      if (!rel) continue
      const file = path.join(dirOf(p.id), rel)
      if (fs.existsSync(file)) shared.add(directoryKey(file))
    }
  }
  const outputs = jobs.filter(
    (j) => j.project === p.id && j.state === 'done' && j.result && erase.has(j.result),
  )
  const updated = new Set(outputs)
  const history = jobs.map((j) =>
    updated.has(j) ? { ...j, resultRemoved: true, message: '已完成，视频版本已删除' } : j,
  )
  const targets = [
    ...checkedJobCaches(outputs),
    ...[...erase].flatMap((id) => mediaFiles(p, byId.get(id)!, shared)),
  ]
  const versions = a.takes.map((id) => 'V' + String(takeNumber(shot, id)).padStart(2, '0')).join('、')
  const entry: Entry = {
    actor: 'human',
    project: p.id,
    action: '删除分镜视频版本',
    at: next.updated,
    detail: (
      s.title +
      ' · 移除 ' +
      removing.size +
      ' 个版本，保留 ' +
      keep.size +
      ' 份引用素材 · ' +
      versions
    ).slice(0, 360),
  }
  const cleanupPending = stageRemoval(targets, (undo) => {
    save(fileOf(p.id), next)
    undo(() => save(fileOf(p.id), p))
    if (outputs.length) {
      const file = path.join(home, 'jobs.json')
      save(file, history)
      undo(() => save(file, jobs))
    }
    save(path.join(home, 'activity.json'), [entry, ...audit])
  })
  projects.set(p.id, next)
  if (outputs.length)
    history.forEach((value, i) => {
      jobs[i] = value
    })
  audit.unshift(entry)
  listeners.forEach((send) => send())
  return { revision: next.rev, removed: removing.size, keptMedia: keep.size, cleanupPending }
}
