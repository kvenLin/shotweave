import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import {
  cfg,
  configFile,
  commit,
  dirOf,
  ensure,
  exec,
  findProject,
  guard,
  id,
  jobs,
  log,
  now,
  projects,
  prefs,
  activate,
  audit,
  under,
  save,
  switchData,
} from './base'
import { inputs, tools, uiOnly, type ToolName } from './contracts'
import { asset, blocks, newShot, type Project, type Shot, type Actor, type Scope } from './types'
import { compose, guide, draft, authorBrief } from './prompts'
import { diagnostics, plan } from './environment'
import { bridgeInfo } from './tela'
import { ingest, still } from './media'
import { enqueue, choose, taskView, pending, cancel, pump, addMedia } from './queue'

export const url = 'http://127.0.0.1:' + Number(process.env.SHOTWEAVE_PORT || 17873)
export function desktop(program: string, args: string[]) {
  const child = spawn(program, args, { windowsHide: true, detached: true, stdio: 'ignore' })
  child.on('error', () => log('worker', '无法打开', program))
  child.unref()
}
function open() {
  if (process.platform === 'win32') desktop('rundll32.exe', ['url.dll,FileProtocolHandler', url])
  else desktop(process.platform === 'darwin' ? 'open' : 'xdg-open', [url])
}
const picker = String.raw`
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$dlg=New-Object System.Windows.Forms.FolderBrowserDialog
if ($dlg.ShowDialog() -eq 'OK'){Write-Output $dlg.SelectedPath}
$dlg.Dispose()`
function inbox(p: Project) {
  return ensure(path.join(dirOf(p.id), 'inbox'))
}
const summaries = (agent = false) =>
  [...projects.values()]
    .filter((p) => !agent || ((!cfg.activeOnly || p.id === prefs.active) && p.rights.includes('read')))
    .map(({ id, title, ratio, rights, updated, shots }) => ({
      id,
      title,
      ratio,
      rights,
      updated,
      count: shots.length,
    }))
export function state() {
  return {
    projects: summaries(),
    project: projects.get(prefs.active) || null,
    config: cfg,
    guide,
    jobs: jobs.slice(0, 120).map(taskView),
    audit: audit.slice(0, 80),
  }
}
function auth(scope: Scope, p?: Project) {
  guard(cfg.agent, '工作台已暂停 AI 访问')
  if (scope === 'install') guard(cfg.allowSetup, '请在工作台的环境设置里开启 AI 安装权限')
  if (p) {
    guard(!cfg.activeOnly || p.id === prefs.active, '只允许访问当前项目')
    guard(p.rights.includes('read') && p.rights.includes(scope), '当前项目未授权 ' + scope)
  }
}
const refCheck = (p: Project, s: Shot) =>
  guard(s.refs.every((x) => asset(p, x)) && new Set(s.refs).size === s.refs.length, '参考素材不存在或有重复')
const mkShot = (v: any): Shot => ({ ...structuredClone(newShot), ...inputs.parse(v), id: id() }) as Shot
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
    rights: ['read', 'write', 'generate', 'export'],
    exports: [],
  }
  p.shots.forEach((s) => refCheck(p, s))
  inbox(p)
  commit(p)
  activate(p.id)
  return p
}
async function author(p: Project, shot?: Shot) {
  const api = new URL(cfg.apiBase.replace(/\/$/, '') + '/chat/completions')
  guard(
    api.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(api.hostname),
    '外部 API 仅允许 HTTPS',
  )
  const key = process.env[cfg.keyEnv]
  const system = shot
    ? 'Return a JSON object with a single "english" field, describing this shot faithfully in cinematic English. Omit spoken lines, retain staging and timing.'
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
            ? [p.look, shot.description, shot.notes, shot.feedback].join('\n')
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
    projects.get(p.id) === p && (revision === undefined || p.rev === revision),
    '项目已更新，请核对最新内容后再保存',
  )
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
export async function invoke(actor: Exclude<Actor, 'worker'>, name: string, raw: unknown): Promise<unknown> {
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
  switch (name) {
    case 'open_studio':
      if (a.show) open()
      return { url }
    case 'inspect_environment':
      return {
        ...(await diagnostics()),
        bridge: await bridgeInfo(),
        engine: cfg.engine,
        profile: cfg.profile,
        allowSetup: cfg.allowSetup,
      }
    case 'setup_plan':
      return plan(a.profile)
    case 'install_profile':
      return { job: enqueue(actor, 'install', undefined, undefined, a) }
    case 'list_projects':
      return { active: prefs.active, projects: summaries(agent), activeOnly: cfg.activeOnly }
    case 'list_jobs':
      return jobs
        .filter(
          (j) =>
            (!a.job || j.id === a.job) &&
            (!agent ||
              summaries(true).some((p) => p.id === j.project) ||
              (!j.project && j.actor === 'agent')),
        )
        .slice(0, 60)
        .map(taskView)
    case 'cancel_job': {
      const j = jobs.find((x) => x.id === a.job)
      guard(j, '任务不存在')
      if (agent) {
        guard(j.actor === 'agent', '只能停止由 AI 发起的任务')
        auth(
          j.action === 'install' ? 'install' : j.action === 'export' ? 'export' : 'generate',
          j.project ? findProject(j.project) : undefined,
        )
      }
      cancel(j.id)
      log(actor, '取消任务', j.title, j.project)
      return { ok: true }
    }
    case 'config': {
      if (Object.keys(a).some((k) => !['agent', 'allowSetup', 'paused', 'activeOnly'].includes(k)))
        guard(!jobs.some(pending), '请先等待队列完成再更换运行配置')
      for (const field of ['data', 'models', 'cache', 'exports'])
        if (a[field]) guard(path.isAbsolute(a[field]), '请使用绝对路径')
      const old = { ...cfg }
      try {
        Object.assign(cfg, a)
        if (cfg.data !== old.data) switchData()
        save(configFile, cfg)
      } catch (e) {
        Object.assign(cfg, old)
        switchData()
        throw e
      }
      log(actor, '修改设置', Object.keys(a).join(' / '))
      setImmediate(pump)
      return { ok: true }
    }
    case 'create_project': {
      const p = newProject(a)
      log(actor, '创建项目', p.title, p.id)
      return { project: p.id, revision: p.rev, shots: p.shots.map((s) => s.id), inbox: inbox(p) }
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
      desktop('explorer.exe', [dir])
      return dir
    }
    case 'shutdown':
      guard(!jobs.some(pending), '任务进行中')
      setTimeout(() => process.exit(), 300)
      return true
  }
  const current = findProject(a.project)
  if (agent && tool) auth(tool.scope, current)
  checkRev(current, a.revision)
  if (name === 'switch_project') {
    activate(current.id)
    return true
  }
  if (name === 'get_project') return { ...current, inbox: inbox(current), blockers: blocks(current) }
  if (name === 'inspect_frame') {
    const frame = await still(current, a.asset, a.time)
    if (agent) auth('read', current)
    return frame
  }
  if (name === 'pending_work')
    return {
      idea: current.idea,
      script: current.script,
      feedback: current.scriptNote,
      look: current.look,
      inbox: inbox(current),
      guide,
      authorBrief,
      shots: current.shots.filter((s) => s.review !== 'approved'),
      assets: current.assets.map(({ id, kind, name, review, note }) => ({ id, kind, name, review, note })),
    }
  if (name === 'attach_media') {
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
    const file = current.exports.find((x) => x.id === a.export)?.path
    guard(file && fs.existsSync(file), '未找到导出文件')
    desktop('explorer.exe', ['/select,', file])
    return true
  }
  const p = structuredClone(current),
    rev = p.rev
  const s = p.shots.find((s) => s.id === a.shot)!
  if (a.shot) guard(s, '镜头不存在')
  let result = s?.id
  switch (name) {
    case 'inspect_prompt':
      return { ...compose(p, s, a.image), guide }
    case 'generate_shot':
      return { job: enqueue(actor, a.kind, p, s, a) }
    case 'export_film':
      return { job: enqueue(actor, 'export', p, undefined, a) }
    case 'rights':
      p.rights = a.rights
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
        ? { ...structuredClone(s), id: id(), review: 'pending' as const, feedback: '' }
        : mkShot(a.values)
      refCheck(p, next)
      p.shots.splice(insert, 0, next)
      p.scriptReview = 'pending'
      result = next.id
      break
    }
    case 'remove_shot':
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
      Object.assign(s, a.values)
      refCheck(p, s)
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
      if (a.task !== 'rewrite') return compose(p, s, a.task === 'image')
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
            jobs.some((j) => j.shot === s.id && pending(j)),
        ),
        '已有镜头素材，请新建项目或逐镜修改',
      )
      p.script = plan?.script || p.script || p.idea
      p.look = plan?.look || p.look
      p.shots = plan ? plan.shots.map(mkShot) : draft(p.script)
      p.shots.forEach((s) => refCheck(p, s))
      p.scriptReview = 'pending'
      break
    }
    default:
      throw Error('操作不存在')
  }
  checkRev(current, rev)
  Object.assign(current, p)
  commit(current)
  log(actor, name, (s ? s.title : p.title) + (a.decision ? ' · ' + a.decision : ''), p.id)
  return { revision: current.rev, shot: result }
}
