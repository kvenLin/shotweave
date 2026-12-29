import { listDocs, searchDocs, readDoc } from './knowledge'
import {
  artOverview,
  configureArt,
  libraryChange,
  recordFinding,
  frameInputs,
  issueTicket,
  recordTicket,
  artEntry,
  reviewBrief,
} from './art'
import { artInput, analyzeStyle, checkArt } from './art-vision'
import { artWarnings } from './art-model'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import { assessmentPlan, filmAssessment, pendingAssessment } from './assessment-requests'
import { linkedQueue } from './linked-queue'
import { deleteTakes } from './take-removal'
import {
  deleteProjects,
  projectHistory,
  projectSummaries,
  renameProject,
  storageChanged,
} from './project-manager'
import {
  cfg,
  home,
  collection,
  shelf,
  configFile,
  commit,
  dirOf,
  ensure,
  exec,
  findProject,
  guard,
  id,
  jobs,
  reserveData,
  log,
  now,
  projects,
  workspace,
  activeProject,
  bindConsole,
  activate,
  audit,
  under,
  save,
  switchData,
} from './base'
import { configureWorkflow, decideWorkflow, reviewWorkflow, workflowView } from './workflow'
import { inputs, tools, uiOnly, type ToolName } from './contracts'
import { ImageWorker } from './image-worker'
import { coaching, allowance, nextRetake, takeDialogue } from './practice'
import { screen } from './screening'
import { inspectVideo } from './video-review'
import { planRetake } from './retake'
import {
  asset,
  hasRight,
  jobScope,
  newShot,
  projectScopes,
  scopeLabels,
  type Project,
  type Shot,
  type Actor,
  type Scope,
} from './types'
import { compose, guide, draft, authorBrief, shotLook } from './prompts'
import { effectiveShot, takePrompt } from './continuity'
import { direction } from './director'
import { topicGuides } from './topic-guides'
import directorGuide from '../skills/shotweave-director/SKILL.md'
import continuityGuide from '../skills/shotweave-director/references/continuity.md'
import performanceGuide from '../skills/shotweave-director/references/performance.md'
import {
  bindingOf,
  ordered,
  speakers,
  refsFor,
  assetFilter,
  castFor,
  confirmedVoices,
  activeImageTasks,
  availableImageTask,
} from './prep'
import { setCast, transfer, unconfirm } from './characters'
import { globalAccess, casting, reuseCast, preparePortraits } from './casting'
import {
  hashContext,
  requestImage,
  taskList,
  claim,
  manage,
  verify,
  imageTask,
  readResult,
  finish,
  inbox,
  imageInstructions,
} from './images'
import { setTimeout as wait } from 'node:timers/promises'
import { assess, context, stillPlan } from './assessment'
import { resolveEngine } from './engine'
import { diagnostics, plan, valid } from './environment'
import { preferReferences, videoModel } from './video'
import { comparePerformance } from './inference'
import { bridgeInfo, videoInfo } from './tela'
import { ingest, still, listen } from './media'
import { inspectAce } from './ace'
import { editMusic, planMusic, audioAsset } from './music'
import { musicWave } from './music-media'
import { reference, selected, transition } from './transition'
import { analyzeMotion, prepareMotion, inspectMotion, discard } from './motion-media'
import { motionLinked } from './motion'
import { inspectPose } from './pose-media'
import { library, filmFile } from './films'
import { showInExplorer } from './explorer'
import { deliverCovers, deliverFilm } from './film-delivery'
import { publisher } from './publisher'
import { CoverImages } from './cover-images'
import {
  enqueue,
  choose,
  queueView,
  retry,
  pending,
  cancel,
  pump,
  addMedia,
  resumeSound,
  recheckSound,
} from './queue'
import { inspectMusic } from './music-inspect'
import { prepareRewrite } from './relyrics/source'
import { studioAddress } from './lifecycle'

export function desktop(program: string, args: string[]) {
  const child = spawn(program, args, { windowsHide: true, detached: true, stdio: 'ignore' })
  child.on('error', () => log('worker', '无法打开', program))
  child.unref()
}
function open(address: string) {
  if (process.platform === 'win32') desktop('rundll32.exe', ['url.dll,FileProtocolHandler', address])
  else desktop(process.platform === 'darwin' ? 'open' : 'xdg-open', [address])
}
const picker = String.raw`
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$dlg=New-Object System.Windows.Forms.FolderBrowserDialog
if ($dlg.ShowDialog() -eq 'OK'){Write-Output $dlg.SelectedPath}
$dlg.Dispose()`
const summaries = (agent = false) =>
  [...projects.values()]
    .filter((p) => !agent || ((!cfg.activeOnly || p.id === activeProject()) && p.rights.includes('read')))
    .map(({ id, title, ratio, rights, updated, shots }) => ({
      id,
      title,
      ratio,
      rights,
      updated,
      count: shots.length,
    }))
function imageQueue(p: Project, job?: string) {
  const tasks = activeImageTasks(p).filter((t) => !job || t.id === job)
  if (!tasks.length) return []
  const hold = workflowView(p).waitFor('images')
  return tasks.map((task) => ({
    id: task.id,
    project: p.id,
    shot: task.shot,
    action: 'image' as const,
    target: task.target,
    state:
      task.scheduled || task.awaitingRenderer ? 'queued' : availableImageTask(task) ? 'pending' : 'claimed',
    reviewWait: task.scheduled || availableImageTask(task) ? hold || undefined : undefined,
    provider: task.provider,
    updated: task.updated,
  }))
}
export function state() {
  const project = projects.get(activeProject())
  return {
    workspace: workspace(),
    workflow: project ? workflowView(project).summary : undefined,
    projects: projectSummaries(),
    shelf: project && globalAccess(project) ? shelf : { ...shelf, artStyles: undefined },
    films: library([...projects.values()]),
    publications: publisher.summary(),
    project: projects.get(activeProject()) || null,
    config: cfg,
    selfliftReady: valid('selflift'),
    imageRuns: imageWorker.status(activeProject()),
    guide,
    jobs: queueView(),
    linkedQueue: linkedQueue(home, activeProject()),
    audit: audit.slice(0, 80),
  }
}
function activeCasting() {
  const p = projects.get(activeProject())
  return p?.rights.includes('read') ? casting(p) : undefined
}
function auth(scope: Scope, p?: Project) {
  guard(cfg.agent, '工作台已暂停 AI 访问')
  if (scope === 'install') guard(cfg.allowSetup, '请在工作台的环境设置里开启 AI 安装权限')
  if (p) {
    guard(!cfg.activeOnly || p.id === activeProject(), '只允许访问当前项目')
    const required = p.rights.includes('read') ? scope : 'read'
    guard(
      hasRight(p.rights, scope),
      '当前项目未授权「' + scopeLabels[required] + '」，请在「AI 接入」中开启。',
    )
  }
}
function checkVoices(p: Project, voices: NonNullable<Project['cast']>) {
  guard(new Set(voices.map((v) => v.role)).size === voices.length, '角色名不能重复')
  guard(
    voices.every((v) => !v.audio || asset(p, v.audio)?.kind === 'audio'),
    '请选择本项目内的音频',
  )
}
function refCheck(p: Project, s: Shot) {
  if (s.binding) {
    const b = ordered(s, s.binding)
    checkVoices(p, b.voices)
    guard(b.voices.length <= 9, '单镜角色数量过多')
    for (const key of [b.first, b.last]) guard(!key || asset(p, key)?.kind === 'image', '首尾帧只能选图片')
    guard(
      b.extras.every((id) => ['video', 'image'].includes(asset(p, id)?.kind || '')),
      '附加参考只能选图片或视频',
    )
    const all = refsFor('reference', b)
    guard(new Set(all).size === all.length, '同一素材不能重复绑定')
    s.binding = b
    s.refs = refsFor(s.mode, b)
  }
  guard(s.refs.length <= 9, '单镜最多发送 9 份参考素材')
  guard(
    s.refs.every((x) => asset(p, x) && !asset(p, x)?.archived) && new Set(s.refs).size === s.refs.length,
    '参考素材不存在、已归档或有重复',
  )
}
function mkShot(v: unknown): Shot {
  const values = inputs.parse(v)
  const s = { ...structuredClone(newShot), ...values, id: id() } as Shot
  if (values.mode) s.modeSource = 'manual'
  preferReferences(s)
  return s
}
function newProject(a: any) {
  const p: Project = {
    id: id(),
    title: a.title,
    idea: a.idea,
    ratio: a.ratio,
    look: a.look,
    script: a.script || a.idea,
    rev: 0,
    updated: now(),
    shots: a.shots?.map(mkShot) ?? draft(a.script || a.idea),
    assets: [],
    scriptReview: 'pending',
    scriptNote: '',
    music: '',
    musicGain: 0.14,
    // Existing grants and newly created projects both require an explicit opt-in for music.
    rights: projectScopes.filter((scope) => scope !== 'generate_music' && scope !== 'generate_sound'),
    ...(a.privateCast ? { shareGlobal: false } : {}),
    exports: [],
  }
  configureWorkflow(p, a.workflow ?? {}, false, true)
  p.shots.forEach((s) => refCheck(p, s))
  return p
}
async function resolveCast(
  p: Project,
  agent: boolean,
  mode: 'idea' | 'storyboard' | 'compose' | 'reuse',
  current?: Project,
) {
  const library = shelf,
    version = library.rev,
    copied: string[] = []
  try {
    const result = await reuseCast(p, mode !== 'idea', copied)
    checkRev(library, version)
    if (current) checkRev(current, p.rev)
    if (agent) auth('write', current)
    guard(globalAccess(p), '全局库授权已撤销')
    for (const s of p.shots) if (result.bound.includes(s.id)) refCheck(p, s)
    if (mode !== 'reuse' || result.imported.length || result.bound.length) {
      commit(p)
      copied.length = 0
      if (current)
        log(
          agent ? 'agent' : 'human',
          mode === 'compose' ? '生成分镜并匹配角色' : '按剧本复用角色',
          result.imported.join('、'),
          p.id,
        )
    }
    return result
  } catch (e) {
    // Only newly-created UUID copies, never an original or a reused project file.
    await Promise.allSettled(copied.map((f) => fs.promises.unlink(f)))
    throw e
  }
}
async function author(p: Project, shot?: Shot) {
  const api = new URL(cfg.apiBase.replace(/\/$/, '') + '/chat/completions')
  guard(
    api.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(api.hostname),
    '外部 API 仅允许 HTTPS',
  )
  const key = process.env[cfg.keyEnv]
  const system = shot
    ? 'Return a JSON object with a single "english" field, describing this shot faithfully in cinematic English. Omit spoken lines, retain staging and timing. Give each reaction a visible cause. Keep lighting consistent unless this shot calls for a change.'
    : authorBrief
  const res = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({
      model: cfg.apiModel,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: shot
            ? [shotLook(p.look), shot.description, shot.notes, shot.feedback].join('\n')
            : p.idea || p.script,
        },
      ],
    }),
  })
  guard(res.ok, '模型 API 请求失败 HTTP ' + res.status)
  const raw = ((await res.json()) as any)?.choices?.[0]?.message?.content || ''
  return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
}
function checkRev(p: Project, revision?: number) {
  guard(
    collection(p.id) === p && (revision === undefined || p.rev === revision),
    '项目已更新，请核对最新内容后再保存',
  )
}
// Keep an audition as a candidate. The reference must be confirmed in the UI before reuse.
async function extractVoice(
  p: Project,
  input: { role: string; take: string; time: number; seconds: number },
  agent: boolean,
) {
  const { role, take, time, seconds } = input
  const rev = p.rev
  const item = asset(p, take)
  const shot = p.shots.find((s) => s.takes.includes(take))
  guard(
    item?.kind === 'video' &&
      item.review !== 'changes' &&
      !item.archived &&
      shot &&
      speakers(shot).length === 1 &&
      speakers(shot)[0] === role,
    '请选择已试听的单人对白镜头',
  )
  guard(time + seconds <= item.duration + 0.04, '选取区间超出原声时长')
  const missing = () =>
    guard(casting(p).missingVoices.includes(role), '音色已有来源、需要核对或该角色没有对白')
  missing()
  const audio = await listen(p, take, time, seconds)
  checkRev(p, rev)
  if (agent) auth('write', p)
  missing()
  const dest = structuredClone(p)
  const existing = dest.cast?.find((c) => c.role === role)
  guard(existing || (dest.cast?.length || 0) < 80, '角色表已满')
  const uid = id(),
    file = 'media/' + uid + '.wav',
    full = path.join(dirOf(p.id), file)
  if (existing) existing.audio = uid
  else (dest.cast ??= []).push({ role, audio: uid })
  dest.assets.unshift({
    id: uid,
    kind: 'audio',
    role,
    name: role + ' · 原声候选.wav',
    file,
    thumbnail: '',
    width: 0,
    height: 0,
    duration: seconds,
    created: now(),
    review: 'pending',
    note: '',
    parent: take,
  })
  ensure(path.dirname(full))
  fs.writeFileSync(full, Buffer.from(audio.data, 'base64'), { flag: 'wx' })
  try {
    commit(dest)
  } catch (e) {
    fs.unlinkSync(full)
    throw e
  }
  log(agent ? 'agent' : 'human', '提取原声音色候选', role, p.id)
  return { asset: uid, role, revision: dest.rev, confirmed: false }
}
export async function importMedia(p: Project, file: string, name: string, sid?: string, agent = false) {
  const a = await ingest(p, file, name)
  checkRev(p)
  if (agent) auth('write', p)
  const shot = p.shots.find((s) => s.id === sid)
  addMedia(p, a, shot, !shot?.take)
  commit(p)
  log(agent ? 'agent' : 'human', '导入素材', a.name, p.id)
  return a
}
const receiving = new Set<string>()
const authorizeImages = (p: Project) => auth('generate_image', p)
export const imageWorker = new ImageWorker(authorizeImages, returnPicture)
export const coverImages = new CoverImages(imageWorker, authorizeImages)
export async function returnPicture(current: Project, task: string, args: any, upload?: string) {
  const check = () => {
    checkRev(current)
    const t = imageTask(current, task)
    if (upload)
      guard(
        (t.state === 'pending' && !t.scheduled) ||
          t.state === 'failed' ||
          (t.state === 'claimed' && !t.direct),
        '请先取消生成或重新登记',
      )
    else {
      authorizeImages(current)
      verify(t, args.lease)
    }
    return t
  }
  check()
  guard(!receiving.has(task), '该任务正在回填，请稍后查看')
  receiving.add(task)
  const folder = dirOf(current.id)
  try {
    const picture = await readResult(current, args, upload)
    let result
    try {
      const t = check()
      result = finish(current, t, picture, args, !!upload)
    } catch (error) {
      // An approval may have been revoked while FFmpeg was reading this return.
      // Only discard the unregistered copies created by this call.
      for (const rel of [picture.file, picture.thumbnail]) {
        const file = path.join(folder, rel)
        if (path.parse(file).name === picture.id && fs.existsSync(file) && under(file, folder))
          fs.unlinkSync(file)
      }
      throw error
    }
    commit(current)
    log(
      upload ? 'human' : imageTask(current, task).direct ? 'worker' : 'agent',
      '图片回填',
      picture.name,
      current.id,
    )
    return {
      ...result,
      revision: current.rev,
      artReview: current.art ? { asset: picture.id, shot: result.shot, next: 'inspect_art' } : undefined,
    }
  } finally {
    receiving.delete(task)
  }
}
export async function invoke(
  actor: Exclude<Actor, 'worker'>,
  name: string,
  raw: unknown,
  client = '',
): Promise<unknown> {
  const agent = actor === 'agent'
  const tool = Object.hasOwn(tools, name) && tools[name as ToolName]
  const schema = tool
    ? tool.shape
    : !agent && Object.hasOwn(uiOnly, name) && uiOnly[name as keyof typeof uiOnly]
  guard(schema, '该入口不支持此操作')
  const parsed = schema.safeParse(raw)
  if (!parsed.success)
    throw Error(parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join(' · '))
  const a: any = parsed.data
  if (agent && tool) auth(tool.scope)
  if (!agent && name.startsWith('publish_') && name !== 'publish_global') {
    if (name === 'publish_draw_cover') return coverImages.start(a)
    if (name === 'publish_cancel_cover') return coverImages.cancel(a)
    const result = await publisher.invoke(name, a)
    return name === 'publish_state' ? { ...result, designs: coverImages.list(a.project, a.film) } : result
  }
  switch (name) {
    case 'list_docs':
      return listDocs()
    case 'search_docs':
      return searchDocs(a.query, a.limit)
    case 'read_doc':
      return readDoc(a)
    case 'delete_takes':
      return deleteTakes(a)
    case 'project_history':
      return projectHistory(a.project)
    case 'rename_project':
      return renameProject(a)
    case 'delete_project':
      return deleteProjects([a], a.deleteExports)
    case 'delete_projects':
      return deleteProjects(a.projects, a.deleteExports)
    case 'list_films': {
      const list = a.project ? [findProject(a.project)] : summaries(agent).map((x) => findProject(x.id))
      if (agent) list.forEach((p) => auth('read', p))
      return library(list)
        .filter((f) => a.archived || !f.archived)
        .map((f) => ({ ...f, ...publisher.coverInfo(f.project, f.id) }))
    }
    case 'open_studio': {
      const url = studioAddress.origin
      const selected = a.project || activeProject()
      if (a.project && agent) auth('read', findProject(a.project))
      if (a.shot) {
        const active = findProject(selected)
        if (agent) auth('read', active)
        guard(
          active.shots.some((v) => v.id === a.shot),
          '当前项目没有这个镜头',
        )
      }
      const params = new URLSearchParams()
      if (a.doc) {
        guard(a.page === 'docs', '文档章节只能在使用指南中打开')
        readDoc({ id: a.doc.id, section: a.doc.section ?? 1, limit: 128 })
      }
      if (a.artTab) guard(a.page === 'art', '美术标签只能在美术指导面板打开')
      if (a.page === 'art') guard(selected, '请先选择一个项目')
      if (a.review) {
        guard(a.page === 'workflow' && a.project, '请指定需要审核的项目并使用 workflow 页面')
        const p = findProject(a.project)
        checkRev(p, a.review.revision)
        const { items, selectionId } = workflowView(p).summary
        const ids = a.review.keys.map((key: string) =>
          items.findIndex((r) => r.key === key && r.state !== 'missing'),
        )
        guard(
          ids.every((i: number) => i >= 0) && new Set(ids).size === ids.length,
          '请选择不同且已就绪的审核项',
        )
        params.set('pick', p.id + '.' + p.rev + '.' + selectionId + '.' + ids.join(','))
      }
      if (selected && (workspace() || a.project)) activate(selected)
      else if (workspace()) bindConsole('')
      if (a.page || a.shot) params.set('page', a.page || 'prepare')
      if (a.shot) params.set('shot', a.shot)
      if (a.doc) {
        params.set('doc', a.doc.id)
        params.set('section', String(a.doc.section ?? 1))
      }
      if (a.artTab) params.set('artTab', a.artTab)
      if (workspace()) params.set('space', workspace())
      const address = params.size ? url + '/?' + params.toString() : url
      if (a.show) open(address)
      return { url: address, workspace: workspace(), active: activeProject(), casting: activeCasting() }
    }
    case 'inspect_environment':
      return {
        ...(await diagnostics(a.checkUpdates)),
        ace: await inspectAce(true),
        bridge:
          cfg.engine === 'mcp' || cfg.engine === 'auto'
            ? await bridgeInfo()
            : { online: false, running: false, workflows: [], disabled: true },
        engine: cfg.engine,
        profile: cfg.profile,
        budget: cfg.budget,
        paused: cfg.paused,
        referenceProfile: videoModel('reference', 'auto', cfg).selected,
        allowSetup: cfg.allowSetup,
      }
    case 'setup_plan':
      return plan(a.profile, await resolveEngine(a.profile, a.engineVersion))
    case 'install_relyric': {
      if (agent) auth('install')
      return { job: enqueue(actor, 'install', undefined, undefined, { profile: 'sheetsage2' }) }
    }
    case 'install_profile': {
      const engineVersion = await resolveEngine(a.profile, a.engineVersion)
      if (agent) auth('install')
      return { job: enqueue(actor, 'install', undefined, undefined, { ...a, engineVersion }) }
    }
    case 'list_projects':
      return {
        workspace: workspace(),
        active: activeProject(),
        projects: summaries(agent),
        activeOnly: cfg.activeOnly,
        casting: activeCasting(),
      }
    case 'retry_job':
      return { job: retry(a.job) }
    case 'list_jobs': {
      const allowed = agent ? new Set(summaries(true).map((p) => p.id)) : null
      if (a.compare) {
        guard(!a.job && !a.includeImages && a.compare[0] !== a.compare[1], '请单独指定两个不同的视频任务')
        const [left, right] = a.compare.map((id: string) =>
          jobs.find(
            (j) =>
              j.id === id &&
              j.state === 'done' &&
              j.action === 'video' &&
              (!allowed || allowed.has(j.project)),
          ),
        )
        guard(
          left && right && left.project === right.project && left.shot === right.shot,
          '需要同一可读分镜的两个已完成视频任务',
        )
        return { jobs: a.compare, ...comparePerformance(left.video, right.video) }
      }
      const local = queueView(
        jobs.filter(
          (j) =>
            (!a.job || j.id === a.job || pending(j)) &&
            (!agent || allowed?.has(j.project) || (!j.project && j.actor === 'agent')),
        ),
        60,
      ).filter((j) => !a.job || j.id === a.job)
      if (!a.includeImages) return local
      // Client-rendered images use claim leases, never a GPU queue slot or a made-up percentage.
      const images = [...projects.values()]
        .filter((p) => !allowed || allowed.has(p.id))
        .flatMap((p) => imageQueue(p, a.job))
      return [...local, ...images]
    }
    case 'cancel_job': {
      const j = jobs.find((x) => x.id === a.job)
      guard(j, '任务不存在')
      if (agent) {
        guard(j.actor === 'agent', '只能停止由 AI 发起的任务')
        auth(jobScope[j.action], j.project ? findProject(j.project) : undefined)
      }
      cancel(j.id)
      log(actor, '取消任务', j.title, j.project)
      return { ok: true }
    }
    case 'config': {
      if (
        Object.keys(a).some(
          (k) => !['agent', 'allowSetup', 'paused', 'activeOnly', 'shareGlobalByDefault'].includes(k),
        )
      )
        guard(!jobs.some(pending) && !imageWorker.busy && !publisher.busy, '请先等待队列完成再更换运行配置')
      for (const field of ['data', 'models', 'cache', 'exports'])
        if (a[field]) guard(path.isAbsolute(a[field]), '请使用绝对路径')
      if (a.ace)
        guard(
          path.isAbsolute(a.ace) &&
            !/^[\\/]{2}/.test(a.ace) &&
            path.basename(a.ace).toLowerCase() === 'acemusic.exe' &&
            fs.statSync(a.ace, { throwIfNoEntry: false })?.isFile(),
          '请选择本机已安装的 acemusic.exe',
        )
      const old = { ...cfg }
      const reservation = a.data && a.data !== old.data ? await reserveData(a.data) : undefined
      if (
        a.data &&
        a.data !== old.data &&
        (JSON.stringify(cfg) !== JSON.stringify(old) ||
          jobs.some(pending) ||
          imageWorker.busy ||
          publisher.busy)
      ) {
        reservation?.cancel()
        throw Error('项目目录或任务有更新，请重试')
      }
      try {
        Object.assign(cfg, a)
        if (cfg.data !== old.data) {
          cfg.shareGlobalByDefault = false
          switchData()
        }
        save(configFile, cfg)
        reservation?.commit()
        if (cfg.data !== old.data || cfg.cache !== old.cache || cfg.exports !== old.exports) storageChanged()
      } catch (e) {
        reservation?.cancel()
        Object.assign(cfg, old)
        switchData()
        throw e
      }
      imageWorker.recheck()
      recheckSound()
      log(actor, '修改设置', Object.keys(a).join(' / '))
      setImmediate(pump)
      return { ok: true }
    }
    case 'create_project': {
      const p = newProject(a)
      const matched = globalAccess(p)
        ? await resolveCast(p, agent, a.shots ? 'storyboard' : 'idea')
        : undefined
      if (!matched) commit(p)
      activate(p.id)
      imageWorker.recheck()
      recheckSound()
      log(actor, '创建项目', p.title, p.id)
      return {
        project: p.id,
        revision: p.rev,
        shots: p.shots.map((s) => s.id),
        inbox: inbox(p),
        matched,
        casting: casting(p),
      }
    }
    case 'pick': {
      const script = a.file
        ? picker.replace('FolderBrowserDialog', 'OpenFileDialog').replace('SelectedPath', 'FileName')
        : picker
      return (
        await exec(
          'powershell.exe',
          ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
          { windowsHide: true },
        )
      ).stdout.trim()
    }
    case 'open_folder': {
      const dir =
        a.place === 'inbox'
          ? inbox(findProject(a.project))
          : ensure(cfg[a.place as 'exports' | 'models' | 'data' | 'cache'])
      await showInExplorer(dir)
      return dir
    }
    case 'shutdown':
      guard(
        !jobs.some((j) => pending(j) && !j.reviewWait) && !imageWorker.busy && !publisher.busy,
        '任务进行中',
      )
      guard(!publisher.hasWindow, '请先关闭镜织的投稿浏览器窗口，避免丢失草稿')
      setTimeout(() => process.exit(), 300)
      return true
  }
  const current = agent ? findProject(a.project) : collection(a.project)
  if (agent && tool) auth(tool.scope, current)
  checkRev(current, a.revision)
  if (
    [
      'get_art_direction',
      'configure_art',
      'inspect_art',
      'record_art_review',
      'art_library',
      'art_check',
      'art_analyze',
      'art_options',
      'art_manual',
      'art_disable',
    ].includes(name)
  )
    guard(current.id !== 'global', '请在普通项目中使用美术指导')
  if (name === 'get_art_direction') return artOverview(current, globalAccess(current), a.shot)
  if (name === 'art_library') {
    guard(globalAccess(current), '本项目没有个人风格库权限')
    checkRev(shelf, a.libraryRevision)
    libraryChange(shelf, a)
    commit(shelf)
    log('human', '个人风格库', a.remove ? '移除风格' : a.replace ? '更新风格' : '保存风格', current.id)
    return { libraryRevision: shelf.rev }
  }
  if (name === 'inspect_art') {
    const rev = current.rev
    const result = await artInput(current, a, () => {
      checkRev(current, rev)
      if (agent) auth('read', current)
    })
    return {
      report: {
        revision: rev,
        plan: result.plan,
        ticket: issueTicket(current, result.fingerprint),
        format: 'jpeg',
        instructions:
          '图 1 是待审图，其余图按 references 顺序作身份对照。写明可见依据，不确定处用 uncertain。',
      },
      images: result.images.map((b) => b.toString('base64')),
    }
  }
  if (name === 'art_check' || name === 'art_analyze') {
    authorizeImages(current)
    guard(imageWorker.available('codex_imagegen'), '图像通道忙，请等待当前任务结束')
    let output: unknown
    await imageWorker.scheduleVision(id(), current.id, async (signal, _render, authorize) => {
      const check = () => {
        signal.throwIfAborted()
        checkRev(current, a.revision)
        guard(authorize() === current, '项目已变动')
      }
      check()
      if (name === 'art_analyze') {
        const draft = await analyzeStyle(current, a.assets, signal, check)
        output = { draft, revision: current.rev }
      } else {
        const row = await checkArt(current, a, signal, check)
        commit(current)
        log('human', '美术检查', row.verdict, current.id)
        output = { row, revision: current.rev }
      }
    })
    return output
  }
  if (name === 'import_global' && a.matchScript) {
    guard(!a.role && !a.asset && !a.asRole, '整片匹配不可同时指定单份素材')
    guard(globalAccess(current), '本项目尚未授权读取全局库')
    checkRev(shelf, a.libraryRevision)
    const result = await resolveCast(structuredClone(current), agent, 'reuse', current)
    const live = findProject(current.id)
    return { ...result, revision: live.rev, casting: casting(live) }
  }
  if (name === 'import_global' || name === 'publish_global') {
    const exporting = name === 'publish_global'
    if (agent) guard(globalAccess(current) && !exporting, '本项目尚未授权读取全局库')
    const from = exporting ? current : shelf,
      to = exporting ? shelf : current
    const dest = structuredClone(to),
      sourceRev = from.rev
    const result = await transfer(from, dest, a)
    checkRev(from, sourceRev)
    checkRev(to, dest.rev)
    if (agent) {
      auth('write', current)
      guard(globalAccess(current), '授权已撤销')
    }
    Object.assign(to, dest)
    commit(to)
    log(actor, name, a.role || result.asset?.name || '', current.id)
    return { ...result, revision: to.rev }
  }
  if (name === 'search_global_assets') {
    guard(globalAccess(current), '本项目尚未授权读取全局库')
    const list = assetFilter(shelf, shelf.assets, a)
    return {
      cast: castFor(shelf).filter(
        (c) =>
          !a.query ||
          c.role.includes(a.query) ||
          shelf.cast?.find((x) => x.role === c.role)?.aliases?.some((v) => v.includes(a.query)),
      ),
      total: list.length,
      items: list
        .slice(a.offset, a.offset + 50)
        .map(({ id, name, kind, review }) => ({ id, name, kind, review })),
    }
  }
  if (name === 'get_cast') {
    const shot = current.shots.find((s) => s.id === a.shot)
    guard(!a.shot || shot, '镜头不存在')
    return {
      characters: castFor(current, shot),
      motionPeople: shot?.motion?.people,
      binding: shot && bindingOf(current, shot),
      sentRefs: shot?.refs,
      globalAvailable: globalAccess(current),
      casting: casting(current, shot),
    }
  }
  if (name === 'list_image_tasks') {
    const deadline = Date.now() + a.waitSeconds * 1000
    while (Date.now() < deadline && !activeImageTasks(current).some(availableImageTask)) {
      await wait(400)
      checkRev(current)
      if (agent) auth('read', current)
    }
    return { tasks: taskList(current, a.all), instructions: imageInstructions }
  }
  if (name === 'claim_image_task') {
    const provider = a.provider || (/codex/i.test(client) ? 'codex_imagegen' : 'client_api')
    const until = Date.now() + 1000 * a.waitSeconds
    for (;;) {
      checkRev(current)
      if (agent) authorizeImages(current)
      guard(availableImageTask(imageTask(current, a.task)), '图片任务已被领取或已结束')
      const reason =
        workflowView(current).waitFor('images') ||
        (!imageWorker.available(provider) ? '生图通道忙，请稍后用同一任务领取，勿重复登记' : '')
      if (!reason) break
      guard(Date.now() < until, reason)
      await new Promise((resolve) => setTimeout(resolve, Math.min(350, until - Date.now())))
    }
  }
  if (name === 'complete_image_task') {
    guard(agent, '请通过生图任务的手动回填入口上传图片')
    return returnPicture(current, a.task, a)
  }
  if (name === 'switch_project') {
    if (a.fromCover && cfg.activeOnly && current.id !== activeProject())
      guard(!imageWorker.busy, '当前项目正在生图，请完成后再切换，以免中断任务')
    activate(current.id)
    imageWorker.recheck()
    recheckSound()
    return true
  }
  if (name === 'get_workflow') {
    const end = Date.now() + 1000 * a.waitSeconds
    while (a.afterRevision === findProject(a.project).rev && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(350, end - Date.now())))
      if (agent) auth('read', findProject(a.project))
    }
    const live = findProject(a.project)
    return {
      ...workflowView(live).summary,
      images: imageQueue(live),
      workspace: workspace(),
      paused: cfg.paused,
      queue: queueView(
        jobs.filter((j) => j.project === live.id),
        6,
      ).map(({ id, shot, state, message, reviewWait, action }) => ({
        id,
        shot,
        state,
        message,
        reviewWait,
        action,
      })),
    }
  }
  if (name === 'get_project')
    return {
      ...current,
      inbox: inbox(current),
      blockers: workflowView(current).summary.blockers,
      casting: casting(current),
    }
  if (name === 'get_direction') {
    const shots = current.shots.filter((s) => !a.shot || a.shot === s.id)
    guard(!a.shot || shots.length, '镜头不存在')
    const library = globalAccess(current) ? shelf.playbook : undefined
    if (a.screen) {
      guard(a.shot, '自动审片需指定镜头')
      const revision = current.rev
      const result = await screen(current, shots[0], a.screen.take, a.screen.start, library)
      checkRev(current, revision)
      if (agent) auth('read', current)
      return result
    }
    return {
      revision: current.rev,
      manual: directorGuide,
      art: current.art?.style,
      continuity: a.continuity ? continuityGuide : undefined,
      performance: a.performance ? performanceGuide : undefined,
      topics:
        a.topics && Object.fromEntries(a.topics.map((k: keyof typeof topicGuides) => [k, topicGuides[k]])),
      casting: casting(current, a.shot ? shots[0] : undefined),
      shots: shots.map((s) => ({
        ...direction(current, s),
        artDirection: current.art
          ? { brief: reviewBrief(current, s), warnings: artWarnings(current, s) }
          : undefined,
        coach: coaching(current, s, library),
        allowance: allowance(current, s, jobs),
      })),
    }
  }
  if (name === 'search_assets') {
    const list = assetFilter(current, current.assets, a)
    return { total: list.length, items: list.slice(a.offset, a.offset + 50).map(({ recipe, ...v }) => v) }
  }
  if (name === 'assess_shots') {
    const shots = a.shot ? current.shots.filter((s) => s.id === a.shot) : current.shots
    guard(!a.shot || shots.length, '镜头不存在')
    return {
      revision: current.rev,
      script: current.script,
      look: current.look,
      shots: shots.map((s) => context(current, s)),
    }
  }
  if (name === 'analyze_motion' || name === 'inspect_motion' || name === 'inspect_pose') {
    const rev = current.rev
    const result = await (name === 'analyze_motion'
      ? analyzeMotion(current, a)
      : name === 'inspect_pose'
        ? inspectPose(current, a)
        : inspectMotion(current, a))
    checkRev(current, rev)
    if (agent) auth('read', current)
    return result
  }
  if (name === 'prepare_motion') {
    const p = structuredClone(current),
      created: Project['assets'] = []
    const check = () => {
      checkRev(current, p.rev)
      if (agent) auth('write', current)
    }
    let shot: Shot
    try {
      shot = await prepareMotion(p, a, created, check)
      refCheck(p, shot)
      check()
      commit(p)
    } catch (error) {
      discard(p, created)
      throw error
    }
    log(actor, name, shot.title, p.id)
    return {
      revision: p.rev,
      shot: shot.id,
      motion: shot.motion,
      refs: shot.refs,
      binding: shot.binding,
      checks: assess(p, shot),
    }
  }
  if (name === 'inspect_video') {
    const rev = current.rev
    const result = await inspectVideo(current, a)
    checkRev(current, rev)
    if (agent) auth('read', current)
    return result
  }
  if (name === 'inspect_transition') {
    const rev = current.rev
    const result = await transition(current, a.shot, a)
    checkRev(current, rev)
    if (agent) auth('read', current)
    return result
  }
  if (name === 'capture_reference') {
    const rev = current.rev
    const s = current.shots.find((x) => x.id === a.shot)
    guard(s, '镜头不存在')
    const c = selected(current, s)
    guard(asset(current, c.take)?.review !== 'changes', '不能提取已退回的素材')
    guard(a.offsetFrames < c.frames, '超出已选用的剪辑范围')
    const index = a.edge === 'in' ? a.offsetFrames : c.frames - 1 - a.offsetFrames
    const cutSource = {
      shot: s.id,
      edge: a.edge,
      offsetFrames: a.offsetFrames,
      time: c.trimIn + index / 24,
      trimIn: c.trimIn,
      trimOut: c.trimOut,
    }
    const cached = current.assets.find(
      (x) =>
        !x.archived &&
        x.review !== 'changes' &&
        x.parent === c.take &&
        x.cutSource?.shot === s.id &&
        x.cutSource.time === cutSource.time &&
        x.cutSource.trimIn === c.trimIn &&
        x.cutSource.trimOut === c.trimOut,
    )
    if (cached) return { asset: cached.id, revision: rev, cutSource: cached.cutSource, reused: true }
    const png = await reference(current, c, index)
    checkRev(current, rev)
    if (agent) auth('write', current)
    const temp = path.join(ensure(cfg.cache), id() + '.png')
    fs.writeFileSync(temp, png, { flag: 'wx' })
    try {
      const image = await ingest(current, temp, s.title + ' · 接戏 ' + cutSource.time.toFixed(3) + 's.png')
      try {
        checkRev(current, rev)
        if (agent) auth('write', current)
        const dest = structuredClone(current)
        addMedia(dest, { ...image, parent: c.take, cutSource, target: 'reference' })
        commit(dest)
      } catch (e) {
        for (const file of [image.file, image.thumbnail])
          if (file) fs.rmSync(path.join(dirOf(current.id), file), { force: true })
        throw e
      }
      log(actor, '提取接戏参考', image.name, current.id)
      return { asset: image.id, revision: findProject(current.id).rev, cutSource, reused: false }
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }
  if (name === 'music_wave') return musicWave(current, a.asset)
  if (name === 'inspect_frame' || name === 'inspect_voice') {
    const frame =
      name === 'inspect_voice'
        ? await listen(current, a.asset, a.time, a.seconds)
        : await still(current, a.asset, a.time)
    checkRev(current)
    if (agent) auth('read', current)
    return frame
  }
  if (name === 'pending_work') {
    const requests = current.shots.flatMap((s, index) =>
      (s.requests || [])
        .filter((n) => !n.closed)
        .map((n) => ({ ...n, shot: s.id, index: index + 1, title: s.title, needsAnswer: !n.answer })),
    )
    const images = {
      workflow: workflowView(current).summary,
      casting: casting(current),
      imageTasks: taskList(current),
      cast: castFor(current),
      imageInstructions,
      directorBudget: current.budgetPlan,
      retakeQueue: current.shots.flatMap((s) => nextRetake(current, s, jobs)),
      unreviewedTakes: current.shots.flatMap((s) =>
        s.takes
          .filter((id) => !s.takeReviews?.[id] && !asset(current, id)?.archived)
          .map((take) => ({
            shot: s.id,
            take,
            motion: asset(current, take)?.motionCheck,
            screening: asset(current, take)?.screening,
            listenFor: takeDialogue(s, asset(current, take)?.recipe)?.notes,
            retake: asset(current, take)?.retake,
            pose: asset(current, take)?.generation?.poseReport,
            poseCheck: asset(current, take)?.generation?.poseCheck,
            poseCheckFailed: asset(current, take)?.generation?.poseCheckFailed,
            motionError: asset(current, take)?.motionError,
          })),
      ),
      assetFeedback: current.assets
        .filter((a) => !a.archived && a.review === 'changes')
        .map(({ id, name, note, kind }) => ({ id, name, note, kind })),
    }
    if (a.requestsOnly) return { revision: current.rev, requests, feedback: current.scriptNote, ...images }
    return {
      ...images,
      revision: current.rev,
      requests,
      assessments: current.shots.map((s) => assess(current, s)).filter((x) => x.attention || x.stale),
      idea: current.idea,
      script: current.script,
      music: current.mv ? { master: current.music, timeline: current.mv } : undefined,
      feedback: current.scriptNote,
      look: current.look,
      inbox: inbox(current),
      guide,
      authorBrief,
      shots: current.shots.filter((s) => s.review !== 'approved' || s.requests?.some((n) => !n.closed)),
      assets: current.assets
        .filter((a) => !a.archived)
        .map(({ id, kind, name, review, note }) => ({ id, kind, name, review, note })),
    }
  }
  if (name === 'import_film' || name === 'set_film_covers') {
    guard(agent && current.id !== 'global', '请通过项目 MCP 入口交付成片')
    const recheck = () => {
      auth('write', current)
      checkRev(current, a.revision)
    }
    recheck()
    return name === 'import_film' ? deliverFilm(current, a, recheck) : deliverCovers(current, a, recheck)
  }
  if (name === 'attach_media') {
    if (a.voiceFrom) {
      guard(!a.filename && !a.shot, '提取音色时不能同时导入文件')
      return extractVoice(current, a.voiceFrom, agent)
    }
    guard(a.filename, '请指定收件箱文件名或单人原声片段')
    guard(!/[\\/:*?"<>|]/.test(a.filename), '请直接指定文件名')
    const dir = inbox(current),
      src = path.join(dir, a.filename)
    guard(
      under(dir, dirOf(current.id)) && under(src, dir) && fs.lstatSync(src).isFile(),
      '仅允许收件箱中的普通文件',
    )
    guard(!a.shot || current.shots.some((s) => s.id === a.shot), '镜头不存在')
    return importMedia(current, src, a.filename, a.shot, agent)
  }
  if (name === 'reveal') {
    const file = filmFile(current, a.export)
    await showInExplorer(file, true)
    return true
  }
  const p = structuredClone(current),
    rev = p.rev
  const s = p.shots.find((s) => s.id === a.shot)!
  if (a.shot) guard(s, '镜头不存在')
  const jobResult = (job: string) => {
    const reason = jobs.find((j) => j.id === job)?.reviewWait
    return reason ? { job, reviewWait: reason } : { job }
  }
  let result = s?.id
  let extra: object = {}
  let direct: ReturnType<typeof claim> | undefined
  switch (name) {
    case 'configure_art':
      configureArt(p, a, globalAccess(current))
      extra = { style: p.art!.style, staging: s?.art }
      break
    case 'art_options':
      guard(p.art, '先应用一份美术设定')
      guard(!a.retries || a.autoCheck, '自动修正需要开启出图质检')
      if (a.autoCheck) authorizeImages(current)
      p.art.autoCheck = a.autoCheck
      p.art.retries = a.retries
      break
    case 'art_disable':
      guard(
        !jobs.some((j) => j.project === p.id && pending(j)) && !activeImageTasks(p).some((t) => t.direct),
        '请先结束本项目排队或生成中的任务',
      )
      p.art = undefined
      break
    case 'record_art_review':
      guard(agent, '请从当前会话查看实际图片并记录结果')
      extra = { review: recordTicket(p, a, a.ticket, a.finding) }
      break
    case 'art_manual': {
      guard(
        ['pending', 'uncertain'].includes(artEntry(p, a).status),
        '已有明确结论。请先修正问题或重新检查图片',
      )
      extra = {
        review: recordFinding(
          p,
          a,
          { verdict: 'pass', issues: [], fix: '', evidence: a.evidence },
          frameInputs(p, a).fingerprint,
          'human',
        ),
      }
      break
    }
    case 'configure_workflow':
    case 'review_workflow':
    case 'decide_workflow': {
      if (name === 'configure_workflow') configureWorkflow(p, a, agent)
      else if (name === 'review_workflow') reviewWorkflow(p, a.keys, a.decision, a.note)
      else decideWorkflow(p, a.accept)
      break
    }
    case 'director_budget': {
      guard(!jobs.some((j) => j.project === p.id && j.retake && pending(j)), '请先取消或等本轮补拍结束')
      p.budgetPlan = a.limit ? { id: id(), limit: a.limit, minutes: a.minutes, since: now() } : undefined
      break
    }
    case 'director_memory': {
      guard(globalAccess(current), '请先启用全局库')
      checkRev(shelf, a.libraryRevision)
      guard(!!a.entry !== !!a.remove, '每次只管理一条经验')
      const all = shelf.playbook || []
      if (a.entry)
        guard(
          all.length < 100 && !all.some((v) => v.lesson.adjust === a.entry.adjust),
          '已收录或全局经验已达 100 条',
        )
      shelf.playbook = a.entry
        ? [{ id: id(), at: now(), lesson: a.entry }, ...all]
        : all.filter((v) => v.id !== a.remove)
      commit(shelf)
      log(actor, '更新全局导演记忆', a.entry ? '收录' : '移除', current.id)
      return { revision: shelf.rev }
    }
    case 'start_imagegen': {
      authorizeImages(current)
      guard(current.id === activeProject(), '请在当前项目内生成图片')
      let task = a.task
      if (!task) {
        let request: string | undefined
        if (s) {
          const notes = (s.requests ??= [])
          const existing = notes.find(
            (n) => !n.closed && !n.answer && n.area === a.target && n.body === a.note,
          )
          request = existing?.id ?? id()
          if (!existing) notes.unshift({ id: request, area: a.target, body: a.note, at: now() })
        }
        task = requestImage(p, { ...a, request })
      }
      const t = imageTask(p, task)
      guard(!receiving.has(t.id), '该任务正在回填')
      if (t.state === 'failed') manage(t, 'retry')
      const reason = workflowView(p).waitFor('images')
      if (reason) {
        guard(availableImageTask(t), '图片任务已被领取或已结束')
        Object.assign(t, {
          direct: true,
          scheduled: true,
          state: 'pending',
          workspace: workspace(),
          message: reason,
          fingerprint: hashContext(p, t),
        })
        extra = { task: t.id, reviewWait: reason }
        break
      }
      direct = claim(p, t, 'codex_imagegen')
      Object.assign(t, { direct: true, awaitingRenderer: true, workspace: workspace() })
      extra = { task: t.id }
      break
    }
    case 'manage_asset': {
      const item = asset(p, a.asset)
      guard(item, '素材不存在')
      if (a.name) item.name = a.name
      if (a.archived !== undefined) {
        if (a.archived) {
          guard(
            !p.cast?.some((c) => c.portrait === item.id || c.audio === item.id),
            '请先从角色资料中解除关联',
          )
          guard(!activeImageTasks(p).some((t) => t.source === item.id), '该素材有未完成的生图任务')
          guard(
            !p.assets.some((a) => !a.archived && a.motionSource?.guide === item.id),
            '该动作引导仍用于候选对照',
          )
          guard(
            p.music !== item.id &&
              !p.mv?.tracks.some((t) => t.asset === item.id) &&
              p.mv?.previous.music !== item.id &&
              !p.shots.some(
                (v) =>
                  v.take === item.id ||
                  v.tuning?.control?.asset === item.id ||
                  v.tuning?.pins?.some((pin) => pin.image === item.id) ||
                  refsFor('reference', bindingOf(p, v)).includes(item.id) ||
                  (v.motion &&
                    [v.motion.source, v.motion.guide, v.motion.first, v.motion.last].includes(item.id)),
              ),
            '素材正在镜头或配乐中使用，请先解除绑定',
          )
        }
        item.archived = a.archived
      }
      break
    }
    case 'request_image':
      if (a.target === 'missing_portraits') {
        if (agent) auth('write', current)
        guard(!a.shot && !a.role && !a.source, '批量补缺不能指定单张来源')
        const tasks = preparePortraits(p, a.note)
        if (!tasks.length) return { revision: p.rev, tasks, casting: casting(p) }
        extra = { tasks, instructions: imageInstructions }
        break
      }
      extra = { task: requestImage(p, a), instructions: imageInstructions }
      break
    case 'claim_image_task':
      extra = claim(
        p,
        imageTask(p, a.task),
        a.provider || (/codex/i.test(client) ? 'codex_imagegen' : 'client_api'),
      )
      break
    case 'heartbeat_image_task':
    case 'fail_image_task': {
      const task = imageTask(p, a.task)
      verify(task, a.lease)
      extra = manage(task, name === 'fail_image_task' ? 'fail' : 'extend', a.message)
      break
    }
    case 'manage_image_task': {
      const task = imageTask(p, a.task)
      if (a.action === 'retry') {
        guard(!task.shot || p.shots.some((s) => s.id === task.shot), '原镜头已移除')
        const note = p.shots.find((s) => s.id === task.shot)?.requests?.find((n) => n.id === task.request)
        if (note) note.closed = false
      }
      extra = manage(task, a.action)
      break
    }
    case 'edit_film': {
      const film = p.exports.find((v) => v.id === a.film)
      guard(film, '作品不存在')
      if (a.final === true) {
        filmFile(p, film.id)
        for (const item of p.exports) item.final = false
        film.archived = false
      }
      if (a.label !== undefined) film.label = a.label
      if (a.note !== undefined) film.note = a.note
      if (a.final !== undefined) film.final = a.final
      if (a.archived !== undefined) {
        film.archived = a.archived
        if (a.archived) film.final = false
      }
      break
    }
    case 'save_characters':
    case 'set_cast': {
      setCast(p, a.cast, name === 'save_characters')
      const candidates = confirmedVoices(p)
      if (a.apply)
        for (const item of p.shots) {
          const b = bindingOf(p, item)
          const voices = b.voices.map((v) => ({
            role: v.role,
            audio: v.audio || candidates.find((c) => c.role === v.role)?.audio || '',
          }))
          if (voices.some((v, i) => v.audio !== b.voices[i].audio)) {
            item.binding = { ...b, voices }
            if (item.mode === 'text' && item.modeSource !== 'manual') item.mode = 'reference'
            refCheck(p, item)
            item.review = 'pending'
          }
        }
      break
    }
    case 'request_changes': {
      guard(s || a.area === 'assessment', '请指定镜头')
      const batch = !s && a.body === filmAssessment ? id() : undefined
      const at = now()
      let added = 0
      for (const item of s ? [s] : p.shots) {
        const tasks = (item.requests ??= [])
        let note = tasks.find((v) => !v.closed && !v.answer && v.area === a.area && v.body === a.body)
        if (!note) {
          note = { id: id(), area: a.area, body: a.body, at, ...(batch && { batch }) }
          tasks.unshift(note)
          added++
        }
        if ((a.image ?? true) && ['first', 'last', 'reference'].includes(a.area)) {
          extra = { task: requestImage(p, { shot: item.id, request: note.id, target: a.area, note: a.body }) }
        }
      }
      if (batch) {
        if (!added) return { revision: p.rev, added }
        extra = { batch, added }
      }
      break
    }
    case 'withdraw_assessment': {
      if (s) {
        const note = s.requests?.find((n) => n.id === a.request)
        guard(note && pendingAssessment(note), '只可撤回未回复、未关闭的评估请求')
        s.requests = s.requests!.filter((n) => n.id !== note.id)
        extra = { removed: 1 }
      } else {
        const group = assessmentPlan(p.shots).batches.find((g) => g.batch === a.batch)
        guard(group, '该批次没有可撤回的全片评估请求')
        for (const shot of p.shots)
          if (shot.requests) shot.requests = shot.requests.filter((n) => !group.pending.has(n.id))
        extra = { removed: group.pending.size }
      }
      break
    }
    case 'respond_to_note':
    case 'close_note': {
      const note = s.requests?.find((n) => n.id === a.request)
      guard(note, '此条意见不存在')
      if (name === 'close_note') {
        note.closed = a.closed
        if (a.closed) for (const t of activeImageTasks(p)) if (t.request === note.id) manage(t, 'cancel')
      } else {
        guard(!note.closed, '此条意见已经关闭')
        note.answer = a.answer
      }
      break
    }
    case 'write_assessment': {
      guard(assess(p, s).fingerprint === a.fingerprint, '分镜或素材已更改，请重新评估')
      s.assessment = { reason: a.reason, first: a.first, last: a.last, at: now(), fingerprint: a.fingerprint }
      for (const note of s.requests || [])
        if (note.area === 'assessment' && !note.closed && !note.answer) note.answer = a.reason
      break
    }
    case 'record_take_review': {
      guard(!agent || s.takeReviews?.[a.take]?.by !== 'human', '本条已有人工观察，请保留原意见')
      const media = asset(p, a.take)
      guard(
        s.takes.includes(a.take) && media?.kind === 'video' && !media.archived,
        '请选择本镜的可用视频版本',
      )
      const { recommendation, performance, sound, range } = a
      if (range)
        guard(
          range.end - range.start >= 1 / 24 - 0.00001 && range.end <= media.duration + 0.002,
          '建议区间超出原片或不足一帧',
        )
      guard(recommendation !== 'trim' || range, '请选择建议剪辑区间')
      if (a.lesson?.at != null) guard(a.lesson.at < media.duration, '证据时间超出候选时长')
      s.takeReviews ??= {}
      s.takeReviews[a.take] = {
        by: actor,
        lesson: a.lesson === null ? undefined : (a.lesson ?? s.takeReviews[a.take]?.lesson),
        recommendation,
        performance,
        sound,
        range,
        observations: a.observations ?? s.takeReviews[a.take]?.observations,
        at: now(),
      }
      extra = { reviewedAt: s.takeReviews[a.take].at }
      break
    }
    case 'inspect_music':
      return inspectMusic(a, p, agent, () => {
        const live = agent ? findProject(p.id) : collection(p.id)
        if (agent) auth('read', live)
        return live
      })
    case 'relyric_music':
    case 'codex_relyric': {
      const { project, revision, ...input } = a
      const relyric = prepareRewrite(p, input)
      return {
        ...jobResult(enqueue(actor, 'music', p, undefined, { relyric })),
        provider: 'ace',
        operation: input.mode,
      }
    }
    case 'generate_music': {
      const { project, revision, ...options } = a
      return jobResult(enqueue(actor, 'music', p, undefined, options))
    }
    case 'generate_sound': {
      guard(p.id !== 'global', 'Sound 需要具体项目')
      guard(a.kind === 'instrumental' || a.bpm === undefined, '只有纯音乐可指定 BPM')
      const { project, revision, ...brief } = a
      return { ...jobResult(enqueue(actor, 'sound', p, undefined, brief)), provider: 'sound' }
    }
    case 'recover_sound':
      return resumeSound(p, a.job, actor)
    case 'edit_music': {
      const { project, revision, ...changes } = a
      editMusic(p, changes)
      break
    }
    case 'leave_mv': {
      guard(p.mv, '当前项目未启用 MV')
      p.music = p.mv.previous.music
      p.musicGain = p.mv.previous.gain
      p.mv = undefined
      p.scriptReview = 'pending'
      break
    }
    case 'create_mv_shots': {
      guard(p.mv && audioAsset(p, p.music).review === 'approved', '请先在工作台试听并人工确认主音乐')
      const image = a.image && asset(p, a.image)
      guard(
        a.mode === 'text'
          ? !a.image
          : image?.kind === 'image' && !image.archived && image.review !== 'changes',
        '请为首帧或多参考选择当前项目的可用图片，文生模式无需图片',
      )
      const plan = planMusic(p)
      guard(plan.shots.length, '已有画面覆盖整首歌曲，请先核对剪辑或使用空白 MV 项目')
      const created = plan.shots.map(({ master, start, end, section, lyric, cue, ...fields }) => {
        const shot = mkShot({
          ...fields,
          ...(a.mode === 'text' ? {} : { mode: a.mode, refs: [a.image] }),
          tuning: { timing: 'cover', cues: cue ? [cue] : [] },
        })
        shot.mv = { master, start, end, section, lyric }
        refCheck(p, shot)
        return shot
      })
      p.shots.push(...created)
      p.scriptReview = 'pending'
      extra = { shots: created.map((v) => v.id) }
      break
    }
    case 'inspect_prompt': {
      guard(!a.inference || (!a.image && !a.target && !a.retake), 'Tela 选项只用于视频，智能补拍沿用原设置')
      if (a.retake) {
        guard(!a.target && !a.image && !a.continuity && !a.pose, '智能补拍仅支持普通视频')
        const plan = planRetake(p, s, a.retake, a.quality)
        return {
          revision: p.rev,
          video: plan.video,
          ...takePrompt(p, plan.shot),
          checks: assess(p, plan.shot),
          sentRefs: plan.shot.refs,
          retake: plan.retake,
          allowance: plan.cap,
          coach: coaching(p, s, globalAccess(p) ? shelf.playbook : undefined),
        }
      }
      guard(!a.pose || (!a.image && !a.target), '图片预览不支持视频姿态重绘')
      if (a.image || a.target) return { ...stillPlan(p, s, a.target), imageInstructions }
      const video = videoInfo(p, s, a.quality, a.continuity, a.pose, a.inference)
      const effective = effectiveShot(s, a.continuity)
      return {
        ...takePrompt(p, s, a.continuity, video.continuity),
        revision: p.rev,
        video,
        sentRefs: [...effective.refs, ...(video.framePlan?.extras ?? [])],
        motion: effective.motion,
        guide,
        cast: castFor(p, effective),
        checks: assess(p, effective),
        direction: direction(p, effective),
        coach: coaching(p, effective, globalAccess(p) ? shelf.playbook : undefined),
      }
    }
    case 'generate_shot': {
      guard(!a.inference || (a.kind === 'video' && !a.retake), 'Tela 选项只用于视频，智能补拍沿用原设置')
      guard(!a.retake || a.kind === 'video', '智能补拍只用于普通视频')
      guard(
        a.kind === 'enhance' || !(a.upscaler || a.detailPrompt || a.referenceImages),
        '超分参数仅用于 enhance',
      )
      guard(!a.pose || a.kind === 'video', '超分不能附带姿态重绘')
      guard(!a.continuity || a.kind === 'video', '超分不能附带续拍参数')
      const job = enqueue(actor, a.kind, p, s, a)
      return a.seeds
        ? {
            ...jobResult(job),
            jobs: jobs
              .filter((j) => j.batch?.id === job)
              .reverse()
              .map((j) => j.id),
          }
        : jobResult(job)
    }
    case 'repair_transition':
      return jobResult(enqueue(actor, 'repair', p, s, a))
    case 'export_film':
      return { job: enqueue(actor, 'export', p, undefined, a) }
    case 'rights':
      p.rights = a.rights
      if (a.shareGlobal !== undefined) p.shareGlobal = a.shareGlobal ?? undefined
      break
    case 'review': {
      if (s) {
        const media = asset(p, s.take)
        if (a.decision === 'approved') guard(media, '请先选定视频')
        s.review = a.decision
        s.feedback = a.note
        if (media) {
          media.review = a.decision
          media.note = a.note
        }
      } else if (a.asset) {
        const media = asset(p, a.asset)
        guard(media, '素材不存在')
        media.review = a.decision
        media.note = a.note
        if (a.decision !== 'approved') unconfirm(p, media.id)
        if (a.redraw) {
          guard(
            p.id !== 'global' && media.kind === 'image' && a.decision === 'changes',
            '仅项目内退回的图片支持重画',
          )
          const body = a.note.trim()
          guard(body && body.length <= 2400, '请在 2400 字内说明改图要求')
          const parent = p.imageTasks?.find((t) => t.result === media.id)
          const shot = p.shots.find((v) => v.id === (a.sourceShot || parent?.shot))
          const b = shot && bindingOf(p, shot)
          const role = p.cast?.find((c) => c.portrait === media.id || c.role === media.role)?.role
          const target = role
            ? 'portrait'
            : !shot
              ? 'reference'
              : b?.first === media.id
                ? 'first'
                : b?.last === media.id
                  ? 'last'
                  : media.target === 'first' || media.target === 'last'
                    ? media.target
                    : 'reference'
          extra = {
            task: requestImage(p, {
              shot: role ? undefined : shot?.id,
              role,
              target,
              source: media.id,
              note: body,
            }),
          }
        }
        if (media.review !== 'approved')
          for (const shot of p.shots) if (shot.take === media.id) shot.review = 'pending'
      } else {
        p.scriptReview = a.decision
        p.scriptNote = a.note
      }
      break
    }
    case 'edit_project': {
      const { project, revision, ...changes } = a
      guard(!p.mv || (a.music === undefined && a.musicGain === undefined), '请在音乐 MV 页调整主音轨')
      guard(!a.music || asset(p, a.music)?.kind === 'audio', '无效的配乐')
      if (Object.keys(changes).some((k) => changes[k] !== p[k as keyof Project])) p.scriptReview = 'pending'
      Object.assign(p, changes)
      break
    }
    case 'add_shot':
    case 'duplicate_shot': {
      const after = a.after || s?.id
      const insert = after ? p.shots.findIndex((v) => v.id === after) + 1 : p.shots.length
      guard(!after || insert > 0, '找不到位置')
      const next = s
        ? {
            ...structuredClone(s),
            id: id(),
            review: 'pending' as const,
            feedback: '',
            requests: [],
            assessment: undefined,
          }
        : mkShot(a.values)
      if (!s && !next.refs.length && !next.binding && p.cast?.length) {
        const b = ordered(next, { first: '', last: '', extras: [], voices: [] }, confirmedVoices(p))
        if (b.voices.some((v) => v.audio)) {
          next.binding = b
          if (!a.values.mode) next.mode = 'reference'
        }
      }
      refCheck(p, next)
      p.shots.splice(insert, 0, next)
      p.scriptReview = 'pending'
      result = next.id
      break
    }
    case 'remove_shot':
      guard(!activeImageTasks(p).some((t) => t.shot === s.id), '请先取消本镜的生图任务')
      guard(!jobs.some((j) => pending(j) && j.shot === s.id), '该镜头仍有任务')
      p.shots = p.shots.filter((x) => x !== s)
      p.scriptReview = 'pending'
      break
    case 'arrange_shots': {
      guard(a.order.length === p.shots.length && new Set(a.order).size === p.shots.length, '需要完整顺序')
      p.shots = a.order.map((id: string) => p.shots.find((x) => x.id === id))
      guard(p.shots.every(Boolean), '不存在的镜头')
      p.scriptReview = 'pending'
      break
    }
    case 'edit_shot': {
      if (
        ['dialogue', 'description', 'title'].some(
          (k) => a.values[k] != null && a.values[k] !== s[k as keyof Shot],
        )
      )
        p.scriptReview = 'pending'
      guard(!(a.values.refs && a.values.binding), '请使用 binding 或旧版 refs 中的一种')
      if (a.values.refs) delete s.binding
      else if (!a.values.binding && a.values.dialogue !== undefined && !s.binding && s.refs.length)
        s.binding = bindingOf(p, s)
      Object.assign(s, a.values)
      if (a.values.mode && s.modeSource) s.modeSource = 'manual'
      if (a.values.roles || a.values.dialogue !== undefined || a.values.binding || a.values.refs)
        preferReferences(s)
      if (!s.binding && a.values.dialogue !== undefined && !a.values.refs && p.cast?.length) {
        const b = ordered(s, { first: '', last: '', extras: [], voices: [] }, confirmedVoices(p))
        if (b.voices.some((v) => v.audio)) {
          s.binding = b
          if (!a.values.mode && s.mode === 'text' && s.modeSource !== 'manual') s.mode = 'reference'
        }
      }
      if (s.binding && !a.values.binding && a.values.dialogue !== undefined)
        s.binding = ordered(s, s.binding, confirmedVoices(p))
      refCheck(p, s)
      if (s.motion && !motionLinked(s)) delete s.motion
      s.review = 'pending'
      break
    }
    case 'edit_cut': {
      if (a.take && a.take !== s.take) choose(p, s, a.take)
      for (const k of ['trimIn', 'trimOut', 'volume'] as const) if (a[k] !== undefined) s[k] = a[k]
      const media = asset(p, s.take)
      guard(
        media && s.trimOut <= media.duration + 0.002 && s.trimOut - s.trimIn >= 1 / 24 - 0.00001,
        '入出点超出范围或不足一帧',
      )
      s.review = 'pending'
      break
    }
    case 'prompt_assist': {
      if (a.task !== 'rewrite') return a.task === 'image' ? stillPlan(p, s) : compose(p, s)
      s.english = z
        .string()
        .trim()
        .min(1)
        .max(12000)
        .parse((await author(p, s)).english)
      s.prompt = ''
      s.review = 'pending'
      break
    }
    case 'compose_script': {
      guard(!activeImageTasks(p).some((t) => t.shot), '请先完成或取消分镜生图任务')
      const r = a.api ? await author(p) : null
      const plan = r
        ? z
            .object({
              script: z.string().max(12000),
              look: z.string().max(12000).optional(),
              shots: z.array(inputs).min(1).max(80),
            })
            .parse(r)
        : null
      guard(
        !p.shots.some(
          (s) =>
            s.takes.length ||
            s.images.length ||
            s.refs.length ||
            (s.binding && refsFor('reference', s.binding).length) ||
            s.requests?.some((n) => !n.closed) ||
            jobs.some((j) => j.shot === s.id && pending(j)),
        ),
        '已有镜头素材，请新建项目或逐镜修改',
      )
      p.script = plan?.script || p.script || p.idea
      p.look = plan?.look || p.look
      p.shots = plan ? plan.shots.map(mkShot) : draft(p.script)
      p.shots.forEach((s) => refCheck(p, s))
      p.scriptReview = 'pending'
      if (globalAccess(p)) {
        checkRev(current, rev)
        const matched = await resolveCast(p, agent, 'compose', current)
        return { revision: p.rev, matched, casting: casting(p) }
      }
      break
    }
    default:
      throw Error('操作不存在')
  }
  checkRev(current, rev)
  Object.assign(current, p)
  commit(current)
  if (['configure_workflow', 'review_workflow', 'decide_workflow'].includes(name))
    extra = { workflow: workflowView(current).summary }
  if (direct) void imageWorker.enqueue(direct)
  if (name === 'rights') {
    imageWorker.recheck()
    recheckSound()
  }
  if (name === 'manage_image_task' && a.action === 'cancel') imageWorker.cancel(a.task)
  log(actor, name, (s ? s.title : p.title) + (a.decision ? ' · ' + a.decision : ''), p.id)
  const report = [
    'edit_project',
    'edit_shot',
    'add_shot',
    'set_cast',
    'compose_script',
    'request_image',
  ].includes(name)
  return { revision: current.rev, shot: result, ...extra, ...(report ? { casting: casting(current) } : {}) }
}
