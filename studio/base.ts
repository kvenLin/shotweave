import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { loadProjectRights, type Config, type Project, type Job, type Entry, type Actor } from './types'
import { lease, directoryKey, type Lease } from './lease'
export const id = randomUUID
export const now = () => new Date().toISOString()
export const root = path.resolve(__dirname, '..')
export const home = path.resolve(process.env.SHOTWEAVE_HOME || path.join(root, '.data'))
export const first = (...paths: string[]) => paths.find((v) => v && fs.existsSync(v)) || ''
export const ensure = (d: string) => {
  fs.mkdirSync(d, { recursive: true })
  return d
}
export const configFile = path.join(ensure(home), 'config.json')
export function read<T>(file: string, empty: T): T {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : empty
}
export function save(file: string, value: any) {
  ensure(path.dirname(file))
  const tmp = file + '.' + id() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flush: true })
    fs.renameSync(tmp, file)
  } catch (error) {
    // A failed index replacement must not leave an extra copy of private project data.
    fs.rmSync(tmp, { force: true })
    throw error
  }
}
export function guard(test: unknown, msg: string): asserts test {
  if (!test) throw Error(msg)
}
export const under = (p: string, dir: string) => {
  const rel = path.relative(fs.realpathSync(dir), fs.realpathSync(p))
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
const near = [path.resolve(root, '..'), path.resolve(root, '../../..')]
const local = (s: string) => first(...near.map((v) => path.join(v, s)))
function defaults(): Config {
  return {
    data: path.join(home, 'projects'),
    models: local('models') || path.join(home, 'models'),
    cache: path.join(home, 'cache'),
    exports: path.join(home, 'exports'),
    tela: '',
    ffmpeg: first(path.join(root, 'bin', 'ffmpeg.exe'), local('tools/ffmpeg/ffmpeg.exe')) || 'ffmpeg.exe',
    python: first(path.join(path.parse(root).root, 'env/ComfyUI/.venv/Scripts/python.exe')),
    port: 17861,
    engine: 'managed',
    engineVersion: '',
    budget: '12gb',
    version: 'cuda128',
    profile: 'nv',
    mirror: false,
    agent: true,
    activeOnly: true,
    shareGlobalByDefault: false,
    allowSetup: false,
    paused: false,
    apiBase: '',
    apiModel: '',
    keyEnv: 'SHOTWEAVE_LLM_KEY',
  }
}
const stored = read<Partial<Config>>(configFile, {})
export const cfg: Config = { ...defaults(), ...stored }
// v0.8 and earlier auto-detected a binary inside the desktop app. Never launch that path during migration.
export const migrateEngine = stored.engineVersion === undefined
if (migrateEngine) {
  const bundled = /[\\/]resources[\\/]bin[\\/]tela\.exe$/i.test(cfg.tela)
  if (bundled) cfg.tela = ''
  if (cfg.engine !== 'mcp') cfg.engine = cfg.tela ? 'cli' : 'managed'
}
export const exec = promisify(execFile)
export type Progress = (n: number, msg: string) => void
export type Run = {
  signal: AbortSignal
  report: Progress
  video?: (update: Partial<NonNullable<Job['video']>>) => void
  transfer?: (update?: Job['download']) => void
}
export function run(
  program: string,
  args: string[],
  ctx: Run,
  line?: (s: string) => void,
  env: NodeJS.ProcessEnv = process.env,
  cwd = home,
) {
  ctx.signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env })
    let log = ''
    function output(s: string) {
      // Terminal thumbnails must not crowd diagnostic lines out of the failure message.
      const clean = s
        .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
        .replace(/[▀▄█▌▐]+/g, '')
        .trim()
      if (clean) log = (log + '\n' + clean).slice(-1800)
      line?.(s)
    }
    child.stdout.setEncoding('utf8').on('data', output)
    child.stderr.setEncoding('utf8').on('data', output)
    const stop = () => {
      if (!child.killed) child.kill()
    }
    ctx.signal.addEventListener('abort', stop, { once: true })
    child.once('error', reject)
    child.once('close', (code) => {
      ctx.signal.removeEventListener('abort', stop)
      if (ctx.signal.aborted) return reject(Error('已停止'))
      if (code === 0) resolve()
      else
        reject(
          Error(
            (/out of memory|allocation failed|heap: physical allocation|cuda.*allocat/i.test(log)
              ? '显存分配失败，未自动修改预算。请释放显存、调整预算或先试小样。\n'
              : '') +
              path.basename(program) +
              ' ' +
              (code ?? '') +
              ' ' +
              log.slice(-800),
          ),
        )
    })
  })
}
export const fileOf = (pid: string) => {
  guard(/^[\w-]+$/.test(pid), '项目编号无效')
  return path.join(cfg.data, pid, 'project.json')
}
export const dirOf = (pid: string) => path.dirname(fileOf(pid))
// Load and compare the same representation without changing files or project revisions.
export function readProject(pid: string) {
  const p = read<Project | null>(fileOf(pid), null)
  if (p?.id === pid) p.rights = loadProjectRights(p.rights)
  return p
}
export const findProject = (pid: string) => {
  const p = projects.get(pid)
  guard(p, '项目不存在')
  return p
}
export const projects = new Map<string, Project>()
// The shared shelf has a separate index. It is never an active or enumerable project.
export let shelf: Project
export function collection(pid: string) {
  return pid === 'global' ? shelf : findProject(pid)
}
export const prefs = { active: '' }
// Only UI project switches and explicit workspace opens bind a console. Never
// trust project names or client labels as session identifiers.
const spaceStore = new AsyncLocalStorage<string>()
const spacesFile = path.join(home, 'workspaces.json')
const spaces = read<Record<string, string>>(spacesFile, {})
export const workspace = () => spaceStore.getStore() || ''
export function withWorkspace<T>(space: unknown, run: () => T): T {
  guard(
    space === undefined || space === '' || (typeof space === 'string' && /^[a-f0-9]{32}$/.test(space)),
    '控制台标识无效',
  )
  return spaceStore.run(space || '', run)
}
export function activeProject(space = workspace()) {
  if (!space || !Object.hasOwn(spaces, space)) return prefs.active
  const bound = spaces[space]
  return projects.has(bound) ? bound : ''
}
export function bindConsole(pid: string) {
  const key = workspace()
  if (key && spaces[key] !== pid) {
    save(spacesFile, { ...spaces, [key]: pid })
    spaces[key] = pid
  }
}
export const projectChanged = new Set<(pid: string) => void>()

export const jobs: Job[] = read(path.join(home, 'jobs.json'), [])
export const audit: Entry[] = read(path.join(home, 'activity.json'), [])
export function log(actor: Actor, action: string, detail: string, project = '') {
  audit.unshift({ actor, action, detail: detail.slice(0, 360), project, at: now() })
  save(path.join(home, 'activity.json'), audit)
}
let unlockData: Lease | undefined
let dataKey = ''
export function checkDataRoot() {
  guard(dataKey === directoryKey(cfg.data), '项目目录已变化，请重新打开工作台')
}
export async function reserveData(dir: string) {
  const key = directoryKey(ensure(dir))
  if (dataKey === key) return
  const release = await lease(dir, 'projects')
  guard(release, '该项目目录已由另一镜织工作台打开')
  return {
    commit() {
      unlockData?.()
      unlockData = release
      dataKey = key
    },
    cancel: release,
  }
}
export function switchData() {
  ensure(cfg.data)
  const shared = read<Project>(fileOf('global'), {
    id: 'global',
    title: '全局素材',
    idea: '',
    script: '',
    look: '',
    ratio: '16:9',
    rev: 0,
    updated: '',
    shots: [],
    assets: [],
    cast: [],
    scriptReview: 'pending',
    scriptNote: '',
    music: '',
    musicGain: 0,
    rights: [],
    exports: [],
  })
  guard(shared.id === 'global' && Array.isArray(shared.assets), '全局素材索引无效')
  const fresh = new Map<string, Project>()
  for (const d of fs.readdirSync(cfg.data, { withFileTypes: true })) {
    if (!d.isDirectory() || !/^[0-9a-f-]{36}$/i.test(d.name)) continue
    const p = readProject(d.name)
    if (p?.id === d.name && Array.isArray(p.shots) && Array.isArray(p.assets)) fresh.set(p.id, p)
  }
  shelf = shared
  projects.clear()
  for (const [k, v] of fresh) projects.set(k, v)
  const prev = read(path.join(home, 'active.json'), '')
  prefs.active = projects.has(prev) ? prev : projects.keys().next().value || ''
}
export function activate(pid: string) {
  findProject(pid)
  bindConsole(pid)
  if (workspace() && prefs.active) return
  prefs.active = pid
  save(path.join(home, 'active.json'), pid)
}
export function commit(p: Project) {
  p.rev++
  p.updated = now()
  save(fileOf(p.id), p)
  if (p.id === 'global') shelf = p
  else projects.set(p.id, p)
  for (const fn of projectChanged) fn(p.id)
}
export function mediaPath(p: Project, aid: string, thumb = false) {
  const a = p.assets.find((x) => x.id === aid)
  guard(a, '素材不存在')
  const rel = thumb ? a.thumbnail : a.file
  guard(rel && /^(media|thumb)[\\/][\w-]+\.[a-z0-9]+$/i.test(rel), '素材路径无效')
  const src = path.join(dirOf(p.id), rel)
  guard(fs.existsSync(src) && under(src, dirOf(p.id)), '素材文件不可用')
  return src
}
export function fixed(s: string) {
  return path.normalize(s)
}
