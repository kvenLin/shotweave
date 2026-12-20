import fs from 'node:fs'
import path from 'node:path'
import {
  audit,
  cfg,
  checkDataRoot,
  commit,
  dirOf,
  fileOf,
  findProject,
  guard,
  home,
  id,
  jobs,
  log,
  now,
  prefs,
  projects,
  read,
  save,
  shelf,
} from './base'
import { filmFile } from './films'
import { taskList } from './images'
import { directoryKey } from './lease'
import { linkedQueue } from './linked-queue'
import { availableImageTask } from './prep'
import { listeners, pending, queueView } from './queue'
import type { Entry, ImageTask, Job, Project } from './types'

// A stale confirmation must never apply to a migrated copy with the same ID and revision.
let storage = id()
export function storageChanged() {
  storage = id()
}

// Async uploads, imports, voice extraction and other calls can write files before
// their final revision check. Hold their project until the request settles.
const inUse = new Map<string, number>()
export function holdProject(pid: string) {
  inUse.set(pid, (inUse.get(pid) || 0) + 1)
  return () => {
    const n = inUse.get(pid)! - 1
    if (n) inUse.set(pid, n)
    else inUse.delete(pid)
  }
}

export type ProjectSummary = Pick<Project, 'id' | 'title' | 'ratio' | 'rights' | 'rev' | 'updated'> & {
  storage: string
  count: number
  assetCount: number
  filmCount: number
  jobCount: number
  auditCount: number
  pendingCount: number
}
const claimed = (t: ImageTask) => t.state === 'claimed' && !availableImageTask(t)
export function projectSummaries(): ProjectSummary[] {
  const rows = new Map<string, ProjectSummary>()
  for (const p of projects.values()) {
    rows.set(p.id, {
      id: p.id,
      title: p.title,
      ratio: p.ratio,
      rights: p.rights,
      rev: p.rev,
      updated: p.updated,
      storage,
      count: p.shots.length,
      assetCount: p.assets.length,
      filmCount: p.exports.length,
      jobCount: p.imageTasks?.length || 0,
      auditCount: 0,
      pendingCount: p.imageTasks?.filter(claimed).length || 0,
    })
  }
  for (const j of jobs) {
    const row = rows.get(j.project)
    if (!row) continue
    row.jobCount++
    if (pending(j)) row.pendingCount++
  }
  for (const e of audit) {
    const row = rows.get(e.project)
    if (row) row.auditCount++
  }
  return [...rows.values()]
}

export type ProjectHistory = {
  jobs: Omit<Job, 'recipe'>[]
  audit: Entry[]
  images: (Omit<ImageTask, 'leaseHash' | 'fingerprint'> & {
    project: string
    title: string
    available: boolean
  })[]
}
export function projectHistory(pid?: string): ProjectHistory {
  const list = pid ? [findProject(pid)] : [...projects.values(), shelf]
  // Keep other projects' pending tasks until queue positions have been calculated.
  const source = pid ? jobs.filter((j) => j.project === pid || pending(j)) : jobs
  const queue = queueView(source, source.length)
  return {
    jobs: pid ? queue.filter((j) => j.project === pid) : queue,
    audit: pid ? audit.filter((e) => e.project === pid) : audit,
    images: list
      .flatMap((p) => taskList(p, true).map(({ fingerprint, ...t }) => ({ ...t, project: p.id })))
      .sort((a, b) => b.created.localeCompare(a.created)),
  }
}

type Selection = { project: string; revision: number; storage: string }
function checkedSelection(a: Selection) {
  const p = findProject(a.project)
  checkDataRoot()
  guard(a.storage === storage && p.rev === a.revision, '项目或工作目录已更新，请重新核对')
  guard(!inUse.has(p.id), '项目正在上传或处理素材，请等待完成后重试')
  const folder = dirOf(p.id)
  guard(
    fs.lstatSync(folder).isDirectory() &&
      path.dirname(directoryKey(folder)) === directoryKey(cfg.data) &&
      fs.lstatSync(fileOf(p.id)).isFile(),
    '项目目录无效或包含重定向，已停止操作',
  )
  const disk = read<Project | null>(fileOf(p.id), null)
  guard(JSON.stringify(disk) === JSON.stringify(p), '磁盘中的项目已变化，请重新打开工作台')
  return p
}
export function renameProject(a: Selection & { title: string }) {
  const p = checkedSelection(a)
  if (p.title === a.title) return { revision: p.rev }
  guard(
    !jobs.some((j) => j.project === p.id && pending(j) && ['export', 'repair'].includes(j.action)),
    '请在导出或接戏修复完成后再重命名',
  )
  const next = { ...p, title: a.title }
  commit(next)
  log('human', '重命名项目', p.title + ' → ' + next.title, p.id)
  return { revision: next.rev }
}

// Compare real paths. Do not trust an absolute export path stored in project.json.
function contains(dir: string, file: string) {
  const rel = path.relative(dir, file)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
function managedFiles(p: Project, deleteExports: boolean) {
  const folders = [dirOf(p.id)]
  const cache = path.join(cfg.cache, 'jobs')
  if (fs.existsSync(cache)) {
    guard(fs.lstatSync(cache).isDirectory(), '任务缓存目录已重定向，无法安全清理')
    const shared = new Set(jobs.filter((j) => j.project !== p.id).map((j) => j.id))
    for (const j of jobs) {
      if (j.project !== p.id || shared.has(j.id) || !/^[0-9a-f-]{36}$/i.test(j.id)) continue
      const folder = path.join(cache, j.id)
      if (!fs.existsSync(folder)) continue
      guard(
        fs.lstatSync(folder).isDirectory() && path.dirname(directoryKey(folder)) === directoryKey(cache),
        '任务缓存路径异常，无法安全清理',
      )
      folders.push(folder)
    }
  }
  const other = [...projects.values(), shelf].filter((v) => v.id !== p.id)
  const retained = new Set(
    other
      .flatMap((v) => v.exports.map((f) => f.path))
      .filter((f) => fs.existsSync(f))
      .map(directoryKey),
  )
  const protectedPaths = [
    home,
    cfg.data,
    cfg.models,
    cfg.cache,
    cfg.exports,
    cfg.python,
    cfg.ffmpeg,
    cfg.tela,
    ...other.map((v) => dirOf(v.id)),
  ]
    .filter((v) => v && fs.existsSync(v))
    .map(directoryKey)
  const roots = folders.map(directoryKey)
  for (const root of roots) {
    guard(
      ![...protectedPaths, ...retained].some((v) => contains(root, v)) &&
        !roots.some((v) => root !== v && contains(root, v)),
      '项目或缓存目录与其他工作目录或作品重叠，已停止删除',
    )
  }
  const films = new Map<string, string>()
  for (const f of p.exports) {
    if (!fs.existsSync(f.path)) continue
    const real = directoryKey(f.path)
    guard(!roots.some((root) => contains(root, real)), '独立作品位于待删目录内，请先将作品移出')
    if (!deleteExports || retained.has(real)) continue
    try {
      const file = filmFile(p, f.id)
      if (
        file === f.path &&
        path.dirname(real) === directoryKey(cfg.exports) &&
        fs.lstatSync(file).nlink === 1 &&
        (f.imported
          ? f.name.endsWith('-import-' + f.id.slice(0, 8) + '.mp4')
          : /-(1080P|720P)-[0-9a-f]{8}\.mp4$/i.test(f.name))
      )
        films.set(real, file)
    } catch {
      // Legacy, missing and untrusted paths stay on disk.
    }
  }
  const linked = path.join(home, 'linked-queue-' + p.id + '.json')
  const targets = [...new Set(folders), ...films.values()]
  if (fs.existsSync(linked) && fs.lstatSync(linked).isFile()) targets.push(linked)
  return { targets, films }
}

export function deleteProject(a: Selection & { confirmTitle: string; deleteExports: boolean }) {
  const p = checkedSelection(a)
  guard(p.title === a.confirmTitle, '请输入完整的项目名称')
  const linked = linkedQueue(home, p.id)
  guard(
    !jobs.some((j) => j.project === p.id && pending(j)) &&
      !p.imageTasks?.some(claimed) &&
      !(linked && !linked.stale && linked.jobs.some((j) => j.state === 'running' || j.state === 'queued')),
    '项目仍有任务进行中，请先等待完成或取消任务',
  )
  const { targets, films } = managedFiles(p, a.deleteExports)
  const active =
    prefs.active !== p.id
      ? prefs.active
      : [...projects.values()]
          .filter((v) => v.id !== p.id)
          .sort((x, y) => y.updated.localeCompare(x.updated))[0]?.id || ''
  const keptJobs = jobs.filter((j) => j.project !== p.id)
  const keptAudit = audit.filter((e) => e.project !== p.id)
  keptAudit.unshift({
    actor: 'human',
    action: '删除项目',
    detail: '已清理项目和关联记录',
    project: '',
    at: now(),
  })

  // Stage on each target's own volume. A locked file or failed index write
  // must leave the project available instead of partially removing its media.
  const undo: (() => void)[] = []
  const staged: string[] = []
  const index = (name: string, before: unknown, after: unknown) => {
    const file = path.join(home, name)
    save(file, after)
    undo.push(() => save(file, before))
  }
  try {
    for (const src of targets) {
      const tmp = path.join(path.dirname(src), '.deleting-' + id())
      fs.renameSync(src, tmp)
      staged.push(tmp)
      undo.push(() => fs.renameSync(tmp, src))
    }
    index('jobs.json', jobs, keptJobs)
    index('activity.json', audit, keptAudit)
    if (active !== prefs.active) index('active.json', prefs.active, active)
  } catch (error) {
    const errors = []
    for (const restore of undo.reverse()) {
      try {
        restore()
      } catch (rollback) {
        errors.push(String(rollback))
      }
    }
    if (errors.length) throw Error('项目清理中断，请检查未还原的目录或索引 ' + errors.join('、'))
    throw Error('项目未删除，请检查文件占用和目录权限。' + String(error))
  }
  projects.delete(p.id)
  prefs.active = active
  jobs.length = audit.length = 0
  for (const j of keptJobs) jobs.push(j)
  for (const e of keptAudit) audit.push(e)
  listeners.forEach((send) => send())
  const cleanupPending: string[] = []
  for (const tmp of staged) {
    try {
      fs.rmSync(tmp, { recursive: true, maxRetries: 2, retryDelay: 25 })
    } catch {
      cleanupPending.push(tmp)
    }
  }
  return { active, deletedExports: films.size, keptExports: p.exports.length - films.size, cleanupPending }
}
