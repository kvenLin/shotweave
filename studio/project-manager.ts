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
  readProject,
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
const claimed = (t: ImageTask) => t.scheduled || (t.state === 'claimed' && !availableImageTask(t))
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
export function checkedSelection(a: Selection) {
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
  const disk = readProject(p.id)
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

// Walk parents once per real path, rather than comparing every pair of job directories.
function inside(roots: Set<string>, file: string) {
  while (!roots.has(file)) {
    const parent = path.dirname(file)
    if (parent === file) return false
    file = parent
  }
  return true
}
function jobDirectories(selected: Job[]) {
  const cache = path.join(cfg.cache, 'jobs')
  if (!selected.length || !fs.existsSync(cache)) return []
  guard(fs.lstatSync(cache).isDirectory(), '任务缓存目录已重定向，无法安全清理')
  const base = directoryKey(cache)
  const batch = new Set(selected)
  const shared = new Set(jobs.filter((j) => !batch.has(j)).map((j) => j.id.toLowerCase()))
  const folders = new Set<string>()
  for (const j of selected) {
    guard(!pending(j), '任务进行中，无法清理缓存')
    if (!/^[0-9a-f-]{36}$/i.test(j.id) || shared.has(j.id.toLowerCase())) continue
    const folder = path.join(cache, j.id)
    if (!fs.existsSync(folder)) continue
    guard(
      fs.lstatSync(folder).isDirectory() && path.dirname(directoryKey(folder)) === base,
      '任务缓存路径异常，无法安全清理',
    )
    folders.add(folder)
  }
  return [...folders]
}
function checkRoots(folders: string[], ids: Set<string>) {
  const other = [...projects.values(), shelf].filter((v) => !ids.has(v.id))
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
  const roots = new Set(folders.map(directoryKey))
  guard(
    roots.size === folders.length &&
      ![...protectedPaths, ...retained].some((v) => inside(roots, v)) &&
      ![...roots].some((v) => inside(roots, path.dirname(v))),
    '项目或缓存目录与其他工作目录或作品重叠，已停止删除',
  )
  return { roots, retained }
}
export function checkedJobCaches(selected: Job[]) {
  const folders = jobDirectories(selected)
  if (folders.length) checkRoots(folders, new Set())
  return folders
}
function managedFiles(selected: Project[], ids: Set<string>, deleteExports: boolean) {
  const targets = [
    ...selected.map((p) => dirOf(p.id)),
    ...jobDirectories(jobs.filter((j) => ids.has(j.project))),
  ]
  const { roots, retained } = checkRoots(targets, ids)
  // A shared movie may appear in several selected projects. Delete it only once,
  // and only if no project outside the selection still uses it.
  const exports = new Set<string>()
  const films = new Map<string, string>()
  for (const p of selected) {
    const linked = path.join(home, 'linked-queue-' + p.id + '.json')
    if (fs.existsSync(linked) && fs.lstatSync(linked).isFile()) targets.push(linked)
    for (const f of p.exports) {
      if (!fs.existsSync(f.path)) {
        exports.add(f.path)
        continue
      }
      const real = directoryKey(f.path)
      exports.add(real)
      guard(!inside(roots, real), '独立作品位于待删目录内，请先将作品移出')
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
  }
  return {
    targets: [...targets, ...films.values()],
    deletedExports: films.size,
    keptExports: exports.size - films.size,
  }
}

// Targets must be validated by the caller. Stage on each target's own volume
// before changing any index. Register an undo after each successful write.
export function stageRemoval(
  targets: string[],
  write: (undo: (restore: () => void) => void) => void,
): string[] {
  const undo: (() => void)[] = []
  const staged: string[] = []
  try {
    for (const src of targets) {
      const tmp = path.join(path.dirname(src), '.deleting-' + id())
      fs.renameSync(src, tmp)
      staged.push(tmp)
      undo.push(() => fs.renameSync(tmp, src))
    }
    write((restore) => undo.push(restore))
  } catch (error) {
    const errors = []
    for (const restore of undo.reverse()) {
      try {
        restore()
      } catch (rollback) {
        errors.push(String(rollback))
      }
    }
    if (errors.length) throw Error('清理中断，请检查未还原的文件、目录或索引 ' + errors.join('、'))
    throw Error('未删除，请检查文件占用和目录权限。' + String(error))
  }
  const cleanupPending: string[] = []
  for (const tmp of staged) {
    try {
      fs.rmSync(tmp, { recursive: true, maxRetries: 2, retryDelay: 25 })
    } catch {
      cleanupPending.push(tmp)
    }
  }
  return cleanupPending
}

export function deleteProjects(selection: Selection[], deleteExports: boolean) {
  const ids = new Set(selection.map((v) => v.project))
  guard(ids.size > 0 && ids.size === selection.length, '请选择项目，不要重复选择同一个项目')
  const selected = selection.map(checkedSelection)
  const busy = new Set(jobs.filter(pending).map((j) => j.project))
  for (const p of selected) {
    const linked = linkedQueue(home, p.id)
    guard(
      !busy.has(p.id) &&
        !p.imageTasks?.some(claimed) &&
        !(linked && !linked.stale && linked.jobs.some((j) => j.state === 'running' || j.state === 'queued')),
      '「' + p.title + '」仍有任务进行中，请先等待完成或取消任务',
    )
  }
  const { targets, deletedExports, keptExports } = managedFiles(selected, ids, deleteExports)
  const active = !ids.has(prefs.active)
    ? prefs.active
    : [...projects.values()]
        .filter((v) => !ids.has(v.id))
        .sort((x, y) => y.updated.localeCompare(x.updated))[0]?.id || ''
  const keptJobs = jobs.filter((j) => !ids.has(j.project))
  const keptAudit = audit.filter((e) => !ids.has(e.project))
  keptAudit.unshift({
    actor: 'human',
    action: '删除项目',
    detail: '已清理 ' + ids.size + ' 个项目和关联记录',
    project: '',
    at: now(),
  })
  const cleanupPending = stageRemoval(targets, (undo) => {
    const index = (name: string, before: unknown, after: unknown) => {
      const file = path.join(home, name)
      save(file, after)
      undo(() => save(file, before))
    }
    index('jobs.json', jobs, keptJobs)
    index('activity.json', audit, keptAudit)
    if (active !== prefs.active) index('active.json', prefs.active, active)
  })
  for (const pid of ids) projects.delete(pid)
  prefs.active = active
  jobs.length = audit.length = 0
  for (const j of keptJobs) jobs.push(j)
  for (const e of keptAudit) audit.push(e)
  listeners.forEach((send) => send())
  return { active, deletedExports, keptExports, cleanupPending }
}
