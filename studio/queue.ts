import path from 'node:path'
import fs from 'node:fs'
import {
  workspace,
  activeProject,
  projectChanged,
  projects,
  findProject,
  ensure,
  guard,
  cfg,
  home,
  save,
  jobs,
  now,
  id,
  log,
  commit,
  dirOf,
  type Run,
} from './base'
import { generate, recipe, videoInfo, waitForBridge } from './tela'
import { reserveGenerator } from './ace'
import { musicCandidate } from './music-worker'
import { installTranscriber } from './relyrics/setup'
import { cachedAnalysis } from './relyrics/source'
import { rewriteTitles } from './relyrics/worker'
import { runSoundJob, soundProject } from './sound-worker'
import { sameMusicGuide } from './music'
import { cleanLatents, storeLatent } from './latent'
import { assess } from './assessment'
import { scan } from './screening'
import { planRetake } from './retake'
import { allowance } from './practice'
import { install, probe } from './environment'
import { ingest, render } from './media'
import { upscale, enhancementPlan } from './upscale'
import { upscalers } from './quality'
import { checkMotion } from './motion-media'
import { repair, repairPlan } from './repair'
import {
  hasRight,
  jobScope,
  asset,
  type Asset,
  type Actor,
  type Project,
  type Shot,
  type Job,
  type Action,
} from './types'
import { workflowView, shootKey, audioRequest } from './workflow'
import { FairLane } from './scheduling'
const localLane = new FairLane(),
  soundLane = new FairLane()
const file = path.join(home, 'jobs.json')
export const listeners = new Set<() => void>()
const notify = () => listeners.forEach((send) => send())
const persist = () => {
  save(file, jobs)
  notify()
}
export const pending = (j: Job) => j.state === 'queued' || j.state === 'running'
let active: AbortController | undefined
let cloud: { job: Job; controller: AbortController } | undefined
const schedulable = (j: Job) => j.state === 'queued' && !j.reviewWait
// Queued jobs carry their actual generation recipe. A held item consumes no
// renderer. Re-evaluate when a human commits, even if the MCP client disconnected.
function refreshHolds(pid?: string) {
  const views = new Map<string, ReturnType<typeof workflowView>>()
  let changed = false
  for (const j of jobs) {
    if (
      j.state !== 'queued' ||
      (!j.shot && j.action !== 'sound' && j.action !== 'music') ||
      (pid && pid !== j.project)
    )
      continue
    const p = projects.get(j.project)
    if (!p || (j.shot && j.recipe.shootKey !== shootKey(p, j.shot))) {
      j.state = 'failed'
      j.message = '排队期间分镜或素材已变化，请重新预览后提交'
      delete j.reviewWait
      j.updated = now()
      changed = true
      continue
    }
    let view = views.get(p.id)
    if (!view) views.set(p.id, (view = workflowView(p)))
    const hold = (j.shot ? view.waitFor('video', j.shot) : view.waitFor('audio', j.id)) || undefined
    if (hold === j.reviewWait) continue
    try {
      if (!hold && j.action === 'video' && !j.retake) {
        // Approval can change the review component of the assessment only.
        const shot = p.shots.find((s) => s.id === j.shot)!
        guard(!shot.refs.some((id) => asset(p, id)?.review === 'changes'), '参考素材已退回，请重新预览')
        j.recipe.fingerprint = assess(p, shot).fingerprint
      }
      if (!hold && j.action === 'repair' && j.shot) {
        // An approval increments the project revision. Carry the original plan
        // forward only when both source clips and both cuts are identical.
        const next = repairPlan(p, j.shot, { ...j.recipe, revision: p.rev })
        for (const side of ['previous', 'next'] as const)
          guard(JSON.stringify(next[side]) === JSON.stringify(j.recipe[side]), '接点剪辑已变化，请重新检查')
        j.recipe.revision = p.rev
      }
    } catch (error) {
      j.state = 'failed'
      j.message = (error as Error).message
      delete j.reviewWait
      j.updated = now()
      changed = true
      continue
    }
    j.updated = now()
    j.reviewWait = hold
    j.message = hold || '审核已通过，等待执行'
    changed = true
  }
  return changed
}
projectChanged.add((pid) => {
  if (refreshHolds(pid)) {
    persist()
    setImmediate(pump)
  }
})
export function recover() {
  for (const j of jobs.filter(pending)) {
    if (j.state === 'queued' && !j.started && j.resumable && !(j.action === 'sound' && j.recipe.submitted))
      continue
    j.state = 'failed'
    j.message = '启动前任务已中断，请核对本地输出后重试'
    if (j.action === 'sound' && j.sound) {
      const candidate = projects.get(j.project)?.assets.find((a) => a.sound?.job === j.id)
      if (candidate) {
        j.result = candidate.id
        j.progress = 1
        j.state = 'done'
        j.message = '已恢复 Sound 候选'
        delete j.recipe.task
      } else {
        j.sound.recoverable = !!j.recipe.task && !j.recipe.recovered
        j.message = j.sound.recoverable
          ? '已中断，可查询原 Sound 任务'
          : 'Sound 连接已中断，请核对原账号记录。不会自动重发。'
      }
    }
  }
  refreshHolds()
  persist()
  if (jobs.some(schedulable)) setImmediate(pump)
}
function registerTake(s: Shot, aid: string) {
  if (s.takes.includes(aid)) return
  if (s.takeNumbers) {
    s.lastTakeNumber = (s.lastTakeNumber ?? s.takes.length) + 1
    s.takeNumbers[aid] = s.lastTakeNumber
  }
  s.takes.unshift(aid)
}
export function choose(p: Project, s: Shot, aid: string) {
  const a = asset(p, aid)
  guard(a?.kind === 'video', '请选择当前项目的视频')
  if (s.take && s.take !== aid) {
    s.savedCuts ??= {}
    s.savedCuts[s.take] = { trimIn: s.trimIn, trimOut: s.trimOut, volume: s.volume }
  }
  registerTake(s, aid)
  s.take = aid
  const saved = s.savedCuts?.[aid]
  s.trimIn = saved?.trimIn ?? 0
  const available = Math.floor((a.duration + 0.001) * 24)
  const frames = p.mv && s.mv ? Math.min(available, s.mv.end - s.mv.start) : available
  s.trimOut = saved?.trimOut ?? frames / 24
  s.volume = saved?.volume ?? s.volume
  s.review = 'pending'
}
export function addMedia(p: Project, a: Asset, s?: Shot, select = true) {
  p.assets.unshift(a)
  if (!s) return
  if (a.kind === 'video') {
    registerTake(s, a.id)
    if (select) choose(p, s, a.id)
  } else if (a.kind === 'image') s.images.unshift(a.id)
}
export function enqueue(
  actor: Actor,
  action: Exclude<Action, 'image'>,
  p: Project | undefined,
  s: Shot | undefined,
  opts: any,
  retryOf?: string,
) {
  const pid = p?.id || '',
    sid = s?.id || ''
  guard(
    !jobs.some((j) => pending(j) && j.shot === sid && j.project === pid && j.action === action),
    '同一任务正在排队',
  )
  let spec: any = { ...opts }
  const plan =
    opts.retake && action === 'video' && p && s ? planRetake(p, s, opts.retake, opts.quality) : undefined
  if (plan) {
    guard(
      p &&
        opts.revision === p.rev &&
        opts.expectedPrompt !== undefined &&
        !opts.seeds &&
        !opts.pose &&
        !opts.continuity,
      '请用相同补拍方案和最新 revision、expectedPrompt 单独提交',
    )
    s = plan.shot
    opts = { ...opts, quality: plan.video.quality, lockedRefs: plan.hashes, inference: plan.video.inference }
  }
  const seeds: number[] | undefined = opts.seeds
  if (seeds) {
    guard(
      action === 'video' && p && p.rev === opts.revision && opts.expectedPrompt !== undefined,
      '多候选请先预览并提交最新 revision 和原文',
    )
    guard(new Set(seeds).size === seeds.length, '候选种子不能重复')
  }
  if (action === 'export') {
    guard(p, '请指定项目')
    const problems = workflowView(p).summary.blockers
    guard(!problems.length, problems.join(' · '))
    guard(!jobs.some((j) => j.project === pid && pending(j)), '请等待该项目的队列完成')
    spec = { revision: p.rev, size: opts.size }
  } else if (action === 'music' || action === 'sound') {
    guard(p && !s, '音乐生成需要项目')
    if (action === 'sound') spec = { brief: opts }
  } else if (action !== 'install') {
    guard(s && p, '找不到镜头')
    if (action === 'repair') {
      spec = repairPlan(p, s.id, opts)
    } else if (action === 'enhance') {
      spec = enhancementPlan(p, s, opts)
    } else {
      const rejected =
        !(s.mode === 'frames' && opts.continuity?.mode === 'extend') &&
        s.refs.some((a) => asset(p, a)?.review === 'changes')
      guard(!rejected, '存在退回的参考素材，请先换掉它')
      spec = {
        ...recipe(p, s, opts.quality, opts),
        shotSeed: s.seed,
        shotSteps: s.steps,
        motionSource: opts.continuity?.mode === 'extend' ? undefined : s.motion,
        fingerprint: plan?.source ?? assess(p, s).fingerprint,
        retakeInput: opts.retake,
      }
    }
  }
  const title =
    (spec.pose
      ? '姿态局部重绘'
      : spec.continuity?.mode === 'extend'
        ? '多帧续拍'
        : spec.continuity
          ? '连续长镜头'
          : {
              music: spec.relyric
                ? rewriteTitles[spec.relyric.mode as keyof typeof rewriteTitles]
                : 'ACE 原创音乐',
              sound: 'ChatGPT Sound',
              video: '生成视频',
              enhance: action === 'enhance' ? upscalers[spec.upscaler as keyof typeof upscalers] : '超分',
              repair: '接戏修复',
              install: opts.profile === 'sheetsage2' ? '转谱环境安装' : '环境安装',
              export: '导出成片',
            }[action]) +
    ' · ' +
    (s?.title ||
      p?.title ||
      (opts.engineVersion ? 'Tela ' + opts.engineVersion + ' · ' + opts.profile : opts.profile))

  if (p && sid) spec.shootKey = shootKey(p, sid)
  const j: Job = {
    workspace: workspace(),
    resumable: !!sid || (action === 'music' && !spec.relyric?.brief) || action === 'sound',
    id: id(),
    project: pid,
    shot: sid,
    title: plan ? '智能补拍 · ' + s!.title : title,
    retake: plan?.retake,
    action,
    actor,
    created: now(),
    updated: now(),
    state: 'queued',
    message: '等待执行',
    progress: 0,
    recipe: spec,
    music:
      action === 'music'
        ? spec.relyric
          ? { operation: spec.relyric.mode, source: spec.relyric.source }
          : {}
        : undefined,
    sound: action === 'sound' ? { kind: opts.kind } : undefined,
    enhancement: action === 'enhance' ? spec : undefined,
    retryOf,
    video:
      action === 'video' && p && s
        ? videoInfo(p, s, opts.quality, opts.continuity, opts.pose, opts.inference)
        : undefined,
  }
  if (p && (sid || action === 'music' || action === 'sound')) {
    const view = workflowView(p, [j, ...jobs])
    const hold = sid ? view.waitFor('video', sid) : view.waitFor('audio', j.id)
    if (hold) j.message = j.reviewWait = hold
    // Unsubmitted Sound is safe to recover. A cloud receipt is never a new request.
    if (j.action === 'sound' && !audioRequest(j)) j.resumable = false
  }
  const variants = seeds?.map(
    (seed, i): Job => ({
      ...j,
      id: i ? id() : j.id,
      batch: { id: j.id, index: i + 1, count: seeds.length },
      recipe: { ...spec, seed },
      video: { ...j.video!, seed },
      title: title + ' · ' + (i + 1) + '/' + seeds.length,
    }),
  ) ?? [j]
  jobs.unshift(...variants.reverse())
  persist()
  log(actor, '加入队列', title, pid)
  setImmediate(pump)
  return j.id
}
export function queueView(source: Job[] = jobs, history = 120) {
  const running = source.filter((j) => j.state === 'running')
  const ready = source.filter(schedulable).reverse()
  const waiting = [
    ...localLane.preview(ready.filter((j) => j.action !== 'sound')),
    ...soundLane.preview(ready.filter((j) => j.action === 'sound')),
    ...source.filter((j) => j.state === 'queued' && j.reviewWait).reverse(),
  ]
  const ended = history ? source.filter((j) => !pending(j)).slice(0, history) : []
  let position = 0,
    cloudPosition = 0
  return [...running, ...waiting, ...ended].map(({ recipe, workspace: _space, ...j }) => {
    if (j.state === 'queued' && !j.reviewWait)
      j.position = j.action === 'sound' ? ++cloudPosition : ++position
    if (j.started)
      j.elapsedSeconds = Math.floor(
        ((j.state === 'running' ? Date.now() : Date.parse(j.updated)) - Date.parse(j.started)) / 1000,
      )
    if (j.state === 'running') {
      const d = j.download
      if (d && d.rate > 0) j.etaSeconds = Math.ceil((d.total - d.bytes) / d.rate)
      else if (j.video && j.progress < 0.91 && j.elapsedSeconds) {
        if (j.video.route === 'mcp' && j.progress > 0.16)
          j.etaSeconds = Math.ceil((j.elapsedSeconds * (1 - j.progress)) / j.progress)
        // The first pass cannot predict the cost of a full-size step.
        else if (!j.video.split && j.video.sampleSeconds && j.video.step && j.video.step >= 3) {
          const since = (Date.now() - Date.parse(j.updated)) / 1000
          const left =
            ((j.video.totalSteps ?? j.video.steps) - j.video.step + 1) * j.video.sampleSeconds - since
          if (left > 0) j.etaSeconds = Math.ceil(left)
        }
      }
    }
    return j
  })
}
export function retry(job: string) {
  const j = jobs.find((v) => v.id === job)
  guard(j && ['failed', 'cancelled'].includes(j.state), '仅可重试失败或取消的任务')
  guard(!j.retake, '智能补拍请从原候选重新核对预算与修改项')
  guard(j.action === 'video' || j.action === 'enhance', '请从原入口重新确认')
  const p = findProject(j.project),
    s = p.shots.find((v) => v.id === j.shot)
  guard(s, '镜头已移除')
  const r = j.recipe
  if (j.action === 'video') {
    guard(
      sameMusicGuide(p, s, j.video?.music) &&
        r.fingerprint === assess(p, s).fingerprint &&
        (r.shotSeed ?? r.seed) === s.seed &&
        (r.shotSteps ?? r.steps) === s.steps &&
        r.mode === s.mode &&
        r.ratio === p.ratio &&
        (r.shotSeconds ?? r.seconds) === s.seconds &&
        r.quality &&
        r.selected === videoInfo(p, s, r.quality).selected,
      '拍摄参数或素材已变化，请在视频生成页重新核对',
    )
  } else guard(s.take === r.take, '当前选片已变化，请重新选择超分')
  return enqueue(
    'human',
    j.action,
    p,
    s,
    {
      expectedPrompt: r.prompt,
      quality: r.quality,
      strength: r.strength,
      upscaler: r.upscaler,
      referenceImages: r.referenceImages,
      detailPrompt: r.detailPrompt,
      seeds: j.batch ? [r.seed] : undefined,
      continuity: r.requested,
      inference: r.inference,
      pose: r.poseRequested,
      revision: p.rev,
    },
    j.id,
  )
}
function monitor(j: Job) {
  let busy = false
  async function sample() {
    if (busy) return
    busy = true
    const row = await probe(
      'nvidia-smi',
      ['--query-gpu=memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
      2500,
    )
    busy = false
    const [used, total, load] = row.split('\n')[0].split(',').map(Number)
    if (j.state === 'running' && total && [used, total, load].every(Number.isFinite)) {
      j.gpu = { used, total, load }
      if (j.music) j.music.peakMiB = Math.max(j.music.peakMiB ?? 0, used)
      if (j.video) j.video.devicePeakMiB = Math.max(j.video.devicePeakMiB ?? 0, used)
      notify()
    }
  }
  void sample()
  return setInterval(sample, 2000)
}
export function cancel(jobId: string) {
  const j = jobs.find((x) => x.id === jobId)
  guard(j && pending(j), '任务已结束')
  if (j.state === 'running') {
    if (j.action === 'sound') {
      if (cloud?.job === j) cloud.controller.abort()
    } else active?.abort()
  } else {
    j.state = 'cancelled'
    j.updated = now()
    j.message = '已取消'
    persist()
  }
}
export function resumeSound(p: Project, job: string, actor: Actor) {
  const j = jobs.find((entry) => entry.id === job && entry.project === p.id && entry.action === 'sound')
  guard(
    j && j.state === 'failed' && j.sound?.recoverable && j.recipe.task && j.recipe.submitted,
    '没有可恢复的 Sound 原任务',
  )
  guard(actor === 'human' || j.actor === 'agent', '不能接管由用户发起的 Sound 任务')
  guard(
    !jobs.some((v) => v.project === p.id && v.action === 'sound' && pending(v)),
    '请先等待当前 Sound 任务完成',
  )
  j.state = 'queued'
  j.updated = now()
  j.sound.recoverable = false
  j.resumable = false
  j.message = '等待查询原 Sound 任务'
  persist()
  log(actor, '查询 Sound 原任务', j.title, p.id)
  setImmediate(pump)
  return { job: j.id }
}
export function recheckSound() {
  if (cloud) {
    try {
      soundProject(cloud.job)
    } catch {
      cloud.controller.abort()
    }
  }
}
async function pumpSound() {
  if (cloud || cfg.paused) return
  const job = soundLane.take(jobs.filter((j) => schedulable(j) && j.action === 'sound').reverse())
  if (!job) return
  const controller = new AbortController()
  cloud = { job, controller }
  try {
    await runSoundJob(job, controller.signal, persist)
  } finally {
    cloud = undefined
    setImmediate(pump)
  }
}
export async function pump() {
  if (cfg.paused) return
  const sound = pumpSound()
  if (active) return sound
  const j = localLane.take(jobs.filter((j) => schedulable(j) && j.action !== 'sound').reverse())
  if (!j) return sound
  void sound.catch(() => {})
  active = new AbortController()
  const signal = active.signal
  const report = (v: number, message: string) => {
    if (Number.isFinite(v)) j.progress = Math.max(j.progress, Math.min(0.99, v))
    j.message = message
    j.updated = now()
    notify()
  }
  let lastStep = 0
  const ctx: Run = {
    signal,
    report,
    video: (delta) => {
      if (!j.video) return
      if (delta.step) {
        const at = Date.now()
        if (lastStep && delta.step > 2) {
          const span = (at - lastStep) / 1000
          j.video.sampleSeconds = j.video.sampleSeconds ? 0.6 * j.video.sampleSeconds + 0.4 * span : span
        }
        lastStep = at
      }
      Object.assign(j.video, delta)
      if (delta.batch || delta.route) persist()
    },
    transfer: (d) => {
      j.download = d
    },
  }
  j.state = 'running'
  j.started = now()
  let releaseGpu: (() => void) | undefined
  const generating = ['video', 'enhance', 'music', 'repair'].includes(j.action)
  let meter: ReturnType<typeof monitor> | undefined
  report(0.01, '准备中')
  persist()
  let work = ''
  let deadline: ReturnType<typeof setTimeout> | undefined,
    expired = false
  try {
    const checkedProject = () => {
      signal.throwIfAborted()
      const p = j.project ? findProject(j.project) : undefined
      if (j.actor === 'agent') {
        guard(cfg.agent, 'AI 接入已暂停')
        if (p)
          guard(
            (!cfg.activeOnly || p.id === activeProject(j.workspace || '')) &&
              hasRight(p.rights, jobScope[j.action]),
            '此项目已切换或权限已撤销',
          )
        if (j.action === 'install') guard(cfg.allowSetup, '安装授权已撤销')
      }
      return p
    }
    let p = checkedProject()
    const checkGate = (project: Project | undefined) => {
      if (!project || !j.shot || !j.resumable) return
      guard(shootKey(project, j.shot) === j.recipe.shootKey, '镜头已变更，请重新确认')
      const reason = workflowView(project).waitFor('video', j.shot)
      guard(!reason, reason)
    }
    checkGate(p)
    const cacheOnly = !!p && j.action === 'music' && cachedAnalysis(p, j.recipe.relyric)
    if (generating && !cacheOnly) {
      releaseGpu = await reserveGenerator(ctx, j.action === 'music', checkedProject)
      if (j.action === 'music') await waitForBridge(ctx)
      p = checkedProject()
      checkGate(p)
      meter = monitor(j)
    }
    if (j.action === 'install') {
      if (j.recipe.profile === 'sheetsage2') await installTranscriber(ctx, checkedProject)
      else await install(j.recipe.profile, ctx, j.recipe.engineVersion)
    } else {
      guard(p, '项目已移走')
      work = ensure(path.join(cfg.cache, 'jobs', j.id))
      if (j.action === 'music') {
        const audio = await musicCandidate(
          j,
          work,
          ctx,
          (fields) => {
            Object.assign(j.music!, fields)
            persist()
          },
          () => checkedProject()!,
          cacheOnly,
        )
        if (audio) {
          p = checkedProject()!
          addMedia(p, audio)
          j.result = audio.id
          j.music!.seconds = audio.duration
        }
      } else if (j.action === 'export') {
        guard(p.rev === j.recipe.revision, '项目有更新，请复核并重新导出')
        const output = await render(structuredClone(p), j.recipe.size, work, ctx)
        p = checkedProject()!
        p.exports.unshift(output)
        j.result = output.id
      } else {
        guard(j.action !== 'image', '图片由接入的 AI 领取，请重新登记生图任务')
        const s = p.shots.find((s) => s.id === j.shot)
        guard(s, '镜头已移除')
        const initial = JSON.stringify(s)
        if (j.retake) {
          const cap = allowance(
            p,
            s,
            jobs.filter((job) => job.state !== 'queued'),
            j.id,
          )
          guard(cap.seconds >= j.retake.estimated, '本轮智能补拍剩余时间不足')
          deadline = setTimeout(() => {
            expired = true
            active?.abort()
          }, cap.seconds * 1000)
        }
        const checkSource = (project: Project) => {
          if (j.action === 'video' && (j.video?.music?.guide || project.mv?.guide)) {
            const shot = project.shots.find((v) => v.id === j.shot)
            guard(
              shot &&
                sameMusicGuide(project, shot, j.video?.music) &&
                assess(project, shot).fingerprint === j.recipe.fingerprint,
              '主音乐、剪点或镜头已变化，请重新预览',
            )
          }
          if (j.retake) {
            const source = project.shots.find((v) => v.id === j.shot)
            guard(
              source && assess(project, source).fingerprint === j.recipe.fingerprint,
              '补拍期间分镜或选片已变化',
            )
            planRetake(project, source, j.recipe.retakeInput, j.recipe.quality, j)
          }
          if (j.enhancement) {
            const shot = project.shots.find((v) => v.id === j.shot)
            guard(shot && shot.take === j.enhancement.take, '超分来源已切换，请重新提交')
            enhancementPlan(project, shot, j.enhancement)
          }
          if (
            j.batch ||
            (j.recipe.inference && !j.retake) ||
            j.recipe.split ||
            j.recipe.framePlan?.control ||
            j.recipe.framePlan?.csv
          ) {
            const shot = project.shots.find((v) => v.id === j.shot)
            guard(
              shot && assess(project, shot).fingerprint === j.recipe.fingerprint,
              '镜头设置或素材变化，请重新预览候选',
            )
            videoInfo(
              project,
              shot,
              j.recipe.quality,
              j.recipe.requested,
              j.recipe.poseRequested,
              j.recipe.inference,
            )
          }
          if (j.recipe.pose) {
            const shot = project.shots.find((v) => v.id === j.shot)
            guard(
              shot &&
                assess(project, shot).fingerprint === j.recipe.fingerprint &&
                JSON.stringify(
                  videoInfo(project, shot, j.recipe.quality, undefined, j.recipe.poseRequested).pose,
                ) === JSON.stringify(j.recipe.pose),
              '重绘来源、引导或拍摄参数变化，请重新预览',
            )
          }
          if (j.recipe.continuity?.mode !== 'extend') return
          const shot = project.shots.find((v) => v.id === j.shot)
          guard(
            shot &&
              JSON.stringify(
                videoInfo(project, shot, j.recipe.quality, j.recipe.requested, undefined, j.recipe.inference)
                  .continuity,
              ) === JSON.stringify(j.recipe.continuity),
            '续拍来源、剪点或参数已变化，请重新预览',
          )
        }
        checkSource(p)
        const file =
          j.action === 'repair'
            ? await repair(p, j.recipe, work, ctx)
            : j.action === 'enhance'
              ? await upscale(p, j.recipe, work, ctx)
              : await generate(j.recipe, work, ctx)
        signal.throwIfAborted()
        report(0.97, '检查输出并回填')
        const verifyResult = () => {
          const latest = checkedProject()!
          checkSource(latest)
          if (j.action === 'repair')
            guard(latest === p && latest.rev === j.recipe.revision, '剪辑发生变化，请重新检查接点')
          return latest
        }
        p = verifyResult()
        const a = await ingest(p, file, path.basename(file), ctx)
        try {
          if (j.action === 'video') {
            a.retake = j.retake
            report(0.98, '自动审片 · 核对画面与原声')
            try {
              a.screening = await scan({ ...p, assets: [a, ...p.assets] }, s, a, signal)
            } catch {
              a.screening = {
                incomplete: true,
                seconds: a.duration,
                checked: 0,
                sound: false,
                black: [],
                holds: [],
                peaks: [],
                quiet: [],
                warnings: ['自动检查未完成，请重查原片'],
              }
            }
          }
          if (j.action === 'video' && j.recipe.motionSource) {
            verifyResult()
            a.motionSource = j.recipe.motionSource
            report(0.98, '核对动作方向、节奏和人物位置')
            try {
              a.motionCheck = await checkMotion(p, j.recipe.motionSource, file, Math.round(a.duration * 24))
            } catch (error) {
              a.motionError = '自动检查未完成，请手动复看。' + (error as Error).message.slice(-220)
            }
          }
          p = verifyResult()
          if (j.video?.inference?.latent) {
            j.video.latent = await storeLatent(
              p.id,
              a.id,
              work,
              j.video,
              path.join(dirOf(p.id), a.file),
              (j.recipe.origin?.data?.segments ?? 0) + 1,
              ctx,
            )
            p = verifyResult()
          }
        } catch (error) {
          if (j.video?.latent)
            fs.rmSync(path.join(dirOf(p.id), 'latent', a.id + '.safetensors'), { force: true })
          for (const f of [a.file, a.thumbnail]) if (f) fs.rmSync(path.join(dirOf(p.id), f), { force: true })
          throw error
        }
        a.name = j.title + ' · ' + ((s.lastTakeNumber ?? s.takes.length) + s.images.length + 1)
        a.recipe = j.recipe.prompt
        a.seed = j.recipe.seed
        if (j.video?.performance) j.video.performance.gpuMiB = j.video.devicePeakMiB
        if (j.video) {
          if (j.started) j.video.elapsedSeconds = Math.round((Date.now() - Date.parse(j.started)) / 1000)
          a.generation = { ...j.video }
        }
        if (j.enhancement) a.enhancement = j.enhancement
        a.parent = j.recipe.take
        if (j.action === 'repair') {
          const { previous, next, motion, sound } = j.recipe
          a.repair = {
            previous: previous.take,
            trimIn: next.trimIn,
            trimOut: next.trimOut,
            motionFrames: motion?.frames,
            region: motion?.region,
            sound,
          }
        }
        const latest = p.shots.find((s) => s.id === j.shot)
        const unchanged =
          latest && (!j.recipe.fingerprint || assess(p, latest).fingerprint === j.recipe.fingerprint)
        addMedia(
          p,
          a,
          latest,
          j.action !== 'repair' &&
            !j.retake &&
            !j.batch &&
            !a.motionSource &&
            j.recipe.continuity?.mode !== 'extend' &&
            !!unchanged &&
            !!latest &&
            JSON.stringify(latest) === initial &&
            !latest.take,
        )
        j.result = a.id
      }
      if (j.action !== 'music' || j.result) commit(p)
      if (j.action === 'export') {
        for (const n of fs.readdirSync(work))
          if (/^shot-\d+\.mkv$|^master\.mp4$/.test(n)) fs.unlinkSync(path.join(work, n))
      }
    }
    j.state = 'done'
    j.progress = 1
    j.message =
      j.action === 'export'
        ? '已导出'
        : j.action === 'music'
          ? j.music?.operation === 'analyze'
            ? '已转谱，可查看唱句与节拍'
            : j.music?.operation === 'draft'
              ? '已生成词稿，可编辑后演唱'
              : j.music?.operation
                ? '换词候选已生成，请试听'
                : '已回填原创音乐候选，请试听后选择'
          : j.action === 'install'
            ? '安装完成'
            : j.recipe.motionSource
              ? '已回填动作候选，待对照选用'
              : '已回填，可审阅'
  } catch (e) {
    j.state = signal.aborted ? 'cancelled' : 'failed'
    j.message = expired
      ? '本轮智能补拍已到时限'
      : signal.aborted
        ? '已取消'
        : (e as Error).message.slice(-950)
  } finally {
    clearTimeout(deadline)
    clearInterval(meter)
    releaseGpu?.()
    if (work && (j.action === 'music' || j.video?.music?.guide)) {
      try {
        fs.rmSync(path.join(work, j.action === 'music' ? 'original.wav' : 'guide.wav'), { force: true })
      } catch {
        j.message += ' · 临时音频待清理'
      }
    }
    if (j.music?.released === false) j.message += ' · 请核对 ACE 服务及显存是否释放'
    if (work && j.recipe.inference?.latent) {
      try {
        cleanLatents(work)
      } catch {
        j.message += ' · 部分临时潜变量待清理'
      }
    }
    // No job retries can consume an AI brief. Keep only the public job status
    // once the temporary account request has returned.
    if (j.action === 'music' && j.recipe.relyric) delete j.recipe.relyric.brief
    active = undefined
    j.updated = now()
    persist()
    log('worker', j.message, j.title, j.project)
    setImmediate(pump)
  }
}
