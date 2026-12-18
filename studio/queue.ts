import path from 'node:path'
import fs from 'node:fs'
import { prefs, findProject, ensure, guard, cfg, home, save, jobs, now, id, log, commit } from './base'
import { generate, recipe } from './tela'
import { bindingOf, refsFor } from './prep'
import { assess } from './assessment'
import { install } from './environment'
import { ingest, enhance, render } from './media'
import {
  blocks,
  asset,
  type Asset,
  type Actor,
  type Project,
  type Shot,
  type Job,
  type Action,
} from './types'
const file = path.join(home, 'jobs.json')
const persist = () => save(file, jobs)
export const pending = (j: Job) => j.state === 'queued' || j.state === 'running'
let active: AbortController | undefined
export function recover() {
  for (const j of jobs.filter(pending)) {
    j.state = 'failed'
    j.message = '启动前任务已中断，请核对本地输出后重试'
  }
  persist()
}
export function choose(p: Project, s: Shot, aid: string) {
  const a = asset(p, aid)
  guard(a?.kind === 'video', '请选择当前项目的视频')
  if (!s.takes.includes(aid)) s.takes.unshift(aid)
  s.take = aid
  s.trimIn = 0
  s.trimOut = Math.floor((a.duration + 0.001) * 24) / 24
  s.review = 'pending'
}
export function addMedia(p: Project, a: Asset, s?: Shot, select = true) {
  p.assets.unshift(a)
  if (!s) return
  if (a.kind === 'video') {
    s.takes.unshift(a.id)
    if (select) choose(p, s, a.id)
  } else if (a.kind === 'image') s.images.unshift(a.id)
}
export function enqueue(
  actor: Actor,
  action: Action,
  p: Project | undefined,
  s: Shot | undefined,
  opts: any,
) {
  const pid = p?.id || '',
    sid = s?.id || ''
  guard(
    !jobs.some(
      (j) =>
        pending(j) &&
        j.shot === sid &&
        j.project === pid &&
        j.action === action &&
        (action !== 'image' || (j.recipe.target || 'reference') === (opts.target || 'reference')),
    ),
    '同一任务正在排队',
  )
  let spec: any = { ...opts }
  if (action === 'export') {
    guard(p, '请指定项目')
    const problems = blocks(p)
    guard(!problems.length, problems.join(' · '))
    guard(!jobs.some((j) => j.project === pid && pending(j)), '请等待该项目的队列完成')
    spec = { revision: p.rev, size: opts.size }
  } else if (action !== 'install') {
    guard(s && p, '找不到镜头')
    if (action === 'enhance') {
      guard(s.take, '先选定一个视频')
      spec = { take: s.take, strength: opts.strength }
    } else {
      const rejected = s.refs.some((a) => asset(p, a)?.review === 'changes')
      guard(action === 'image' || !rejected, '存在退回的参考素材，请先换掉它')
      spec = {
        ...recipe(p, s, action === 'image', opts.quality, opts),
        fingerprint: assess(p, s).fingerprint,
      }
    }
  }
  const title =
    {
      image: opts.target === 'last' ? '生成尾帧' : opts.target === 'first' ? '生成首帧' : '生成参考图',
      video: '生成视频',
      enhance: '超分',
      install: '环境安装',
      export: '导出成片',
    }[action] +
    ' · ' +
    (s?.title || p?.title || opts.profile)
  const j: Job = {
    id: id(),
    project: pid,
    shot: sid,
    title,
    action,
    actor,
    created: now(),
    updated: now(),
    state: 'queued',
    message: '等待执行',
    progress: 0,
    recipe: spec,
  }
  jobs.unshift(j)
  persist()
  log(actor, '加入队列', title, pid)
  setImmediate(pump)
  return j.id
}
export const taskView = (j: Job) => {
  const { recipe, ...rest } = j
  return rest
}
export function cancel(jobId: string) {
  const j = jobs.find((x) => x.id === jobId)
  guard(j && pending(j), '任务已结束')
  if (j.state === 'running') active?.abort()
  else {
    j.state = 'cancelled'
    j.message = '已取消'
    persist()
  }
}
export async function pump() {
  if (active || cfg.paused) return
  const j = jobs.findLast((job) => job.state === 'queued')
  if (!j) return
  active = new AbortController()
  const signal = active.signal
  const report = (v: number, message: string) => {
    j.progress = Math.max(0, Math.min(0.99, v))
    j.message = message
    j.updated = now()
  }
  const ctx = { signal, report }
  j.state = 'running'
  report(0.01, '准备中')
  persist()
  let work = ''
  try {
    const p = j.project ? findProject(j.project) : undefined
    if (j.actor === 'agent') {
      guard(cfg.agent, 'AI 接入已暂停')
      if (p)
        guard(
          (!cfg.activeOnly || p.id === prefs.active) &&
            p.rights.includes('read') &&
            p.rights.includes(j.action === 'export' ? 'export' : 'generate'),
          '此项目已切换或权限已撤销',
        )
      if (j.action === 'install') guard(cfg.allowSetup, '安装授权已撤销')
    }
    if (j.action === 'install') {
      await install(j.recipe.profile, ctx)
    } else {
      guard(p, '项目已移走')
      work = ensure(path.join(cfg.cache, 'jobs', j.id))
      if (j.action === 'export') {
        guard(p.rev === j.recipe.revision, '项目有更新，请复核并重新导出')
        const output = await render(structuredClone(p), j.recipe.size, work, ctx)
        p.exports.unshift(output)
        j.result = output.id
      } else {
        const s = p.shots.find((s) => s.id === j.shot)
        guard(s, '镜头已移除')
        const initial = JSON.stringify(s)
        const file =
          j.action === 'enhance'
            ? await enhance(p, j.recipe.take, work, j.recipe.strength, ctx)
            : await generate(j.recipe, work, ctx)
        signal.throwIfAborted()
        report(0.97, '检查输出并回填')
        const a = await ingest(p, file, path.basename(file), ctx)
        signal.throwIfAborted()
        a.name = j.title + ' · ' + (s.takes.length + s.images.length + 1)
        a.recipe = j.recipe.prompt
        a.target = j.recipe.target
        a.seed = j.recipe.seed
        a.parent = j.recipe.take
        const latest = p.shots.find((s) => s.id === j.shot)
        const unchanged =
          latest && (!j.recipe.fingerprint || assess(p, latest).fingerprint === j.recipe.fingerprint)
        addMedia(p, a, latest, !!unchanged && !!latest && JSON.stringify(latest) === initial && !latest.take)
        if (
          latest &&
          unchanged &&
          !latest.take &&
          a.kind === 'image' &&
          (a.target === 'first' || a.target === 'last')
        ) {
          const binding = bindingOf(p, latest)
          if (!binding[a.target] && refsFor('reference', binding).length < 9) {
            binding[a.target] = a.id
            latest.binding = binding
            if (latest.mode === 'text') latest.mode = 'frames'
            latest.refs = refsFor(latest.mode, binding)
          }
        }
        j.result = a.id
      }
      commit(p)
      if (j.action === 'export') {
        for (const n of fs.readdirSync(work))
          if (/^shot-\d+\.mkv$|^master\.mp4$/.test(n)) fs.unlinkSync(path.join(work, n))
      }
    }
    j.state = 'done'
    j.progress = 1
    j.message = j.action === 'export' ? '已导出' : j.action === 'install' ? '安装完成' : '已回填，可审阅'
  } catch (e) {
    j.state = signal.aborted ? 'cancelled' : 'failed'
    j.message = signal.aborted ? '已取消' : (e as Error).message.slice(-950)
  } finally {
    active = undefined
    j.updated = now()
    persist()
    log('worker', j.message, j.title, j.project)
    setImmediate(pump)
  }
}
