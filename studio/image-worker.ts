import { commit, findProject, log, projects } from './base'
import { type claim, hashContext, imageTask, manage, verify } from './images'
import { renderImage, type ImageRenderer } from './codex-image'
import type { Project } from './types'

type Plan = ReturnType<typeof claim>
type Job = { plan: Plan; ctl: AbortController; stage: string }
type Accept = (
  p: Project,
  task: string,
  result: Awaited<ReturnType<ImageRenderer>> & { lease: string },
) => Promise<unknown>

// Only UI clicks enter this queue. Pending MCP tickets are never scanned for work.
export class ImageWorker {
  private jobs = new Map<string, Job>()
  private covers = new Map<string, { project: string; ctl: AbortController }>()
  private tail = Promise.resolve()
  constructor(
    private authorize: (p: Project) => void,
    private accept: Accept,
    private render: ImageRenderer = renderImage,
  ) {}
  get busy() {
    return this.jobs.size > 0 || this.covers.size > 0
  }
  status(project: string) {
    return Object.fromEntries(
      [...this.jobs].filter(([, j]) => j.plan.project === project).map(([id, j]) => [id, j.stage]),
    )
  }
  cancel(task: string) {
    this.jobs.get(task)?.ctl.abort(Error('已取消本次生成'))
    this.covers.get(task)?.ctl.abort(Error('已取消本次封面生成'))
  }
  // Share the serial ImageGen lane. Cover candidates have a separate history, no shot or MCP lease.
  scheduleCover(
    task: string,
    project: string,
    work: (signal: AbortSignal, render: ImageRenderer, check: () => Project) => Promise<void>,
  ) {
    const ctl = new AbortController()
    this.covers.set(task, { project, ctl })
    const check = () => {
      ctl.signal.throwIfAborted()
      const p = findProject(project)
      this.authorize(p)
      return p
    }
    const job = this.tail.then(async () => {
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
    this.tail = job.catch(() => console.error('无法保存封面任务，请检查工作目录。'))
    return job
  }
  recheck() {
    for (const { project, ctl } of this.covers.values()) {
      try {
        this.authorize(findProject(project))
      } catch {
        ctl.abort(Error('项目或生图授权已变化，已停止封面生成。'))
      }
    }
    for (const job of this.jobs.values()) {
      try {
        this.check(job)
      } catch {
        job.ctl.abort(Error('任务或项目授权已变更，请重新核对。'))
      }
    }
  }
  private check(job: Job, auth = true) {
    const p = findProject(job.plan.project)
    const t = imageTask(p, job.plan.task)
    verify(t, job.plan.lease)
    if (auth) this.authorize(p)
    return { p, t }
  }
  enqueue(plan: Plan) {
    const job = { plan, ctl: new AbortController(), stage: '已排队' }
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
    this.tail = this.tail
      .then(async () => {
        const timeout = setTimeout(
          () => job.ctl.abort(Error('等待 Codex 超时。请先查看生成记录，避免重复消耗额度。')),
          12 * 60_000,
        )
        try {
          job.ctl.signal.throwIfAborted()
          const queued = this.check(job)
          if (queued.t.fingerprint !== hashContext(queued.p, queued.t))
            throw Error('排队期间参考图或分镜有变化，请核对后重新生成。')
          job.stage = '连接本机 Codex'
          const picture = await this.render(plan, job.ctl.signal, (stage) => {
            job.stage = stage
          })
          job.ctl.signal.throwIfAborted()
          const { p } = this.check(job)
          job.stage = '校验与回填'
          await this.accept(p, plan.task, { ...picture, lease: plan.lease })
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
      })
      .catch(() => {
        console.error('图片任务状态保存失败，请检查工作目录。')
      })
    return this.tail
  }
}

export function recoverImages() {
  for (const p of projects.values()) {
    let changed = false
    for (const t of p.imageTasks ?? []) {
      if (t.direct && t.state === 'claimed') {
        manage(t, 'fail', '工作台已重启，本次生成中断。请核对 Codex 图片记录，未自动重试。')
        changed = true
      }
    }
    if (changed) commit(p)
  }
}
