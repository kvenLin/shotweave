import { artEntry } from './art'
import { holdProject } from './project-manager'
import { afterArtDraw } from './art-vision'
import { FairLane } from './scheduling'
import { workflowView } from './workflow'
import { commit, findProject, log, projects, workspace, withWorkspace, guard, projectChanged } from './base'
import { claim, hashContext, imageTask, manage, verify } from './images'
import { renderImage, type ImageRenderer } from './codex-image'
import type { Project } from './types'

type Plan = ReturnType<typeof claim>
type Job = { space: string; plan: Plan; ctl: AbortController; stage: string }
type Accept = (
  p: Project,
  task: string,
  result: Awaited<ReturnType<ImageRenderer>> & { lease: string },
) => Promise<unknown>

function occupied(provider: string) {
  for (const p of projects.values())
    for (const t of p.imageTasks || [])
      if (!t.direct && t.state === 'claimed' && t.provider === provider && (t.expires || 0) > Date.now())
        return true
  return false
}
// Only UI clicks enter this queue. Pending MCP tickets are never scanned for work.
export class ImageWorker {
  private jobs = new Map<string, Job>()
  private covers = new Map<string, { project: string; ctl: AbortController; space: string }>()
  private tail = Promise.resolve()
  private lane = new FairLane()
  private waiting: { project: string; run: () => Promise<void> }[] = []
  private drawing = false
  private wake?: ReturnType<typeof setTimeout>
  // A claim held by a different Codex client shares the same ImageGen slot.
  // A separate client API has its own lane and never takes a local GPU slot.
  available(provider: string) {
    return !(provider === 'codex_imagegen' && this.busy) && !occupied(provider)
  }
  private serial(project: string, work: () => Promise<void>) {
    const space = workspace()
    const promise = new Promise<void>((resolve, reject) => {
      this.waiting.push({ project, run: () => withWorkspace(space, work).then(resolve, reject) })
    })
    this.dispatch()
    return promise
  }
  private dispatch() {
    if (this.drawing || !this.waiting.length) return
    if (occupied('codex_imagegen')) {
      if (!this.wake)
        this.wake = setTimeout(() => {
          this.wake = undefined
          this.dispatch()
        }, 750).unref()
      return
    }
    const next = this.lane.take(this.waiting)!
    this.waiting.splice(this.waiting.indexOf(next), 1)
    this.drawing = true
    void Promise.resolve()
      .then(next.run)
      .finally(() => {
        this.drawing = false
        this.dispatch()
      })
  }
  // Only previously clicked UI tasks are durable. A pending MCP request is
  // never converted into an account call, including after a service restart.
  resume(pid: string) {
    const p = projects.get(pid)
    const tasks = p?.imageTasks?.filter((t) => t.scheduled && t.state === 'pending').reverse()
    if (!p || !tasks?.length) return
    if (workflowView(p).waitFor('images')) return
    for (const t of tasks)
      withWorkspace(t.workspace || '', () => {
        try {
          this.authorize(p)
          guard(t.fingerprint === hashContext(p, t), '排队期间分镜或参考已变化，请重新提交')
          delete t.scheduled
          const plan = claim(p, t, 'codex_imagegen')
          Object.assign(t, { direct: true, awaitingRenderer: true, workspace: workspace() })
          commit(p)
          void this.enqueue(plan)
        } catch (e) {
          manage(t, 'fail', (e as Error).message)
          commit(p)
        }
      })
  }
  constructor(
    private authorize: (p: Project) => void,
    private accept: Accept,
    private render: ImageRenderer = renderImage,
  ) {
    projectChanged.add((pid) => {
      if (projects.get(pid)?.imageTasks?.some((t) => t.scheduled)) setImmediate(() => this.resume(pid))
      if (this.waiting.length) setImmediate(() => this.dispatch())
    })
  }
  get busy() {
    return this.jobs.size > 0 || this.covers.size > 0
  }
  status(project: string) {
    const p = projects.get(project)
    const held = p?.imageTasks?.filter((t) => t.scheduled) || []
    return Object.fromEntries([
      ...held.map((t) => [t.id, t.message || '等待审核']),
      ...[...this.jobs].filter(([, j]) => j.plan.project === project).map(([id, j]) => [id, j.stage]),
    ]) as Record<string, string>
  }
  cancel(task: string) {
    this.jobs.get(task)?.ctl.abort(Error('已取消本次生成'))
    this.covers.get(task)?.ctl.abort(Error('已取消本次图片操作'))
  }
  // Share the serial ImageGen lane. Cover candidates have a separate history, no shot or MCP lease.
  scheduleVision(
    task: string,
    project: string,
    work: (signal: AbortSignal, render: ImageRenderer, check: () => Project) => Promise<void>,
  ) {
    const ctl = new AbortController()
    this.covers.set(task, { project, ctl, space: workspace() })
    const check = () => {
      ctl.signal.throwIfAborted()
      const p = findProject(project)
      this.authorize(p)
      return p
    }
    const job = this.serial(project, async () => {
      const timeout = setTimeout(
        () => ctl.abort(Error('等待 Codex 超时，请检查生图记录，未自动重试。')),
        12 * 60_000,
      )
      try {
        await work(ctl.signal, this.render, check)
      } finally {
        clearTimeout(timeout)
        this.covers.delete(task)
      }
    })
    this.tail = Promise.all([this.tail, job.catch(() => console.error('图片分析或生成任务未完成。'))]).then(
      () => {},
    )
    return job
  }
  recheck() {
    for (const { project, ctl, space } of this.covers.values()) {
      try {
        withWorkspace(space, () => this.authorize(findProject(project)))
      } catch {
        ctl.abort(Error('项目或生图授权已变化，已中止图片操作。'))
      }
    }
    for (const job of this.jobs.values()) {
      try {
        if (job.stage === '美术检查')
          withWorkspace(job.space, () => this.authorize(findProject(job.plan.project)))
        else this.check(job)
      } catch {
        job.ctl.abort(Error('任务或项目授权已变更，请重新核对。'))
      }
    }
  }
  private check(job: Job, auth = true) {
    const p = findProject(job.plan.project)
    const t = imageTask(p, job.plan.task)
    verify(t, job.plan.lease)
    if (auth) withWorkspace(job.space, () => this.authorize(p))
    return { p, t }
  }
  enqueue(plan: Plan) {
    const job = { space: workspace(), plan, ctl: new AbortController(), stage: '已排队' }
    this.jobs.set(plan.task, job)
    const heartbeat = setInterval(() => {
      try {
        const { p, t } = this.check(job)
        manage(t, 'extend')
        commit(p)
      } catch {
        job.ctl.abort(Error('任务或项目授权已变更，请重新核对。'))
      }
    }, 5 * 60_000)
    heartbeat.unref()
    const running = this.serial(plan.project, async () => {
      const timeout = setTimeout(
        () => job.ctl.abort(Error('等待 Codex 超时。请先查看生成记录，避免重复消耗额度。')),
        12 * 60_000,
      )
      try {
        job.ctl.signal.throwIfAborted()
        const queued = this.check(job)
        if (queued.t.artAttempt) {
          const { p, t } = queued
          guard(
            p.art?.autoCheck &&
              p.art.retries >= queued.t.artAttempt &&
              t.source &&
              t.repairOf &&
              imageTask(p, t.repairOf).result === t.source &&
              p.assets.some((a) => a.id === t.source && !a.archived && a.review === 'pending') &&
              artEntry(p, { asset: t.source, shot: t.shot }).status === 'fix',
            '返工授权、原图状态或审核结论已变更，本次未生成',
          )
        }
        const reason = workflowView(queued.p).waitFor('images')
        if (reason) {
          manage(queued.t, 'cancel')
          manage(queued.t, 'retry')
          Object.assign(queued.t, { direct: true, scheduled: true, workspace: job.space, message: reason })
          commit(queued.p)
          return
        }
        if (queued.t.fingerprint !== hashContext(queued.p, queued.t))
          throw Error('排队期间参考图或分镜有变化，请核对后重新生成。')
        // Persist the point of no return before contacting the account. Only
        // local queue entries that never crossed it can resume after a crash.
        if (queued.t.awaitingRenderer) {
          delete queued.t.awaitingRenderer
          commit(queued.p)
        }
        job.stage = '连接本机 Codex'
        const picture = await this.render(plan, job.ctl.signal, (stage) => {
          job.stage = stage
        })
        job.ctl.signal.throwIfAborted()
        const { p } = this.check(job)
        job.stage = '校验与回填'
        // Accepting the result releases the claim before the asynchronous inspection ends.
        // Keep the project alive across that boundary, including a revoked or failed inspection.
        const release = holdProject(plan.project)
        try {
          await this.accept(p, plan.task, { ...picture, lease: plan.lease })
          clearInterval(heartbeat)
          if (p.art?.autoCheck) {
            job.stage = '美术检查'
            await afterArtDraw(p, plan.task, job.ctl.signal, () => {
              guard(p === findProject(plan.project), '项目已更新')
              withWorkspace(job.space, () => this.authorize(p))
            })
          }
        } finally {
          release()
        }
      } catch (e) {
        // Never let a stale completion overwrite a cancellation or a new lease.
        let current
        try {
          current = this.check(job, false)
        } catch {
          return
        }
        const { p, t } = current
        const msg = e instanceof Error ? e.message : '生成失败，请检查本机 Codex。'
        manage(
          t,
          'fail',
          /([a-z]:[\\/]|[\\/]Users[\\/]|[\\/]home[\\/]|ENOENT|EACCES)/i.test(msg)
            ? '无法读取本机程序或图片，请检查 Codex CLI、媒体工具和文件权限。'
            : msg.slice(0, 250),
        )
        commit(p)
        log('worker', 'ImageGen 失败', t.id, p.id)
      } finally {
        clearTimeout(timeout)
        clearInterval(heartbeat)
        if (this.jobs.get(plan.task) === job) this.jobs.delete(plan.task)
      }
    }).catch(() => {
      console.error('图片任务状态保存失败，请检查工作目录。')
    })
    this.tail = Promise.all([this.tail, running]).then(() => {})
    return this.tail
  }
}

export function recoverImages() {
  for (const p of projects.values()) {
    let changed = false
    for (const t of p.imageTasks ?? []) {
      if (t.direct && t.state === 'claimed') {
        if (t.awaitingRenderer) {
          const space = t.workspace
          manage(t, 'cancel')
          manage(t, 'retry')
          Object.assign(t, { direct: true, scheduled: true, workspace: space, message: '等待恢复出图' })
        } else manage(t, 'fail', '工作台已重启，本次生成中断。请核对 Codex 图片记录，未自动重试。')
        changed = true
      }
    }
    if (changed) commit(p)
  }
}
