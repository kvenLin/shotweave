import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import type { uiOnly } from './contracts'
import { dirOf, findProject, guard, id, log, now, read, save } from './base'
import { holdProject } from './project-manager'
import { coverFolder, source, verify } from './publisher'
import {
  coverPrompt,
  coverSizes,
  designing,
  ratioFor,
  type CoverDesign,
  type CoverInput,
} from './publication'
import { convertCover } from './film-delivery'
import { directCovers, recentIdeas, maxCoverImages } from './cover-director'
import { coverCast, portraitImage } from './cover-cast'
import { reviewCover } from './cover-review'
import { withImageSource } from './images'
import type { ImageWorker } from './image-worker'
import type { Project } from './types'

type Start = z.infer<typeof uiOnly.publish_draw_cover>
type Cancel = z.infer<typeof uiOnly.publish_cancel_cover>
type Snapshot = ReturnType<typeof source>

function failure(detail: unknown) {
  const message = detail instanceof Error ? detail.message : '生成封面失败'
  return /[\\\/]|ENOENT|EACCES|Command failed|[a-z]:/i.test(message)
    ? '无法处理画面，请检查 Codex CLI、FFmpeg 和本机文件权限。'
    : message.slice(0, 240)
}

export class CoverImages {
  private cache = new Map<string, CoverDesign[]>()
  private watching = new WeakMap<CoverDesign, string>()
  constructor(
    private worker: ImageWorker,
    private authorize: (p: Project) => void,
    private direct = directCovers,
    private review = reviewCover,
  ) {}
  private file(project: string) {
    return path.join(dirOf(project), 'cover-images.json')
  }
  private history(project: string) {
    const file = this.file(project)
    let list = this.cache.get(file)
    if (!list) {
      list = read<CoverDesign[]>(file, [])
      let dirty = false
      for (const item of list)
        if (designing(item)) {
          item.state = 'failed'
          item.message = '上次生图已中断，请先检查 Codex 记录，未自动重试。'
          dirty = true
        }
      if (dirty) save(file, list)
      this.cache.set(file, list)
    }
    return list
  }
  list(project: string, film: string) {
    return this.history(project).filter((v) => v.film === film)
  }
  cancel(a: Cancel) {
    const item = this.list(a.project, a.film).find((v) => v.id === a.task)
    guard(item && designing(item), '该封面任务已结束')
    item.state = 'cancelled'
    item.message = '已停止，不会回填。已发出的请求可能仍计入额度。'
    this.worker.cancel(item.id)
    const shared = this.watching.get(item)
    if (shared && !this.history(a.project).some((v) => this.watching.get(v) === shared && designing(v)))
      this.worker.cancel(shared)
    save(this.file(a.project), this.history(a.project))
    return { ok: true }
  }
  // Share film analysis across destinations. Each image remains independently cancellable.
  private inspectBatch(a: Start, items: CoverDesign[], before: Snapshot, refs: Map<CoverDesign, Snapshot[]>) {
    const { project, film } = a
    const key = id(),
      file = this.file(project),
      release = holdProject(project)
    for (const item of items) this.watching.set(item, key)
    const pending = () => items.filter(designing)
    const job = this.worker.scheduleVision(key, project, async (signal, _render, authorized) => {
      const check = () => {
        const p = authorized()
        if (a.useCast) guard(p.rev === a.filmRevision, '项目已变化，请重新确认成片与定妆')
        guard(pending().length && this.file(project) === file, '封面设计已停止')
        verify(project, film, undefined, before)
      }
      const staged: string[] = []
      let saved = false
      try {
        check()
        for (const item of pending()) item.state = 'watching'
        const p = authorized()
        const cast = a.useCast ? coverCast(p, film) : undefined
        const plans = await this.direct(
          before.file,
          {
            ...a,
            channels: pending().map((v) => v.channel),
            recent: recentIdeas(this.history(project), film),
            cast,
            portrait: cast ? (id) => portraitImage(p, id, signal) : undefined,
          },
          signal,
          check,
          (stage) => {
            for (const item of pending()) item.message = stage
          },
        )
        check()
        const ids = new Map<number | Buffer, string>()
        const dir = coverFolder(project)
        const store = (key: number | Buffer, jpeg: Buffer) => {
          let uid = ids.get(key)
          if (!uid) {
            uid = id()
            const src = path.join(dir, uid + '.jpg')
            fs.writeFileSync(src, jpeg, { flag: 'wx', mode: 0o600 })
            staged.push(src)
            ids.set(key, uid)
          }
          return uid
        }
        for (const item of pending()) {
          const plan = plans.get(item.channel)
          if (!plan || plan.mode === 'unavailable' || (plan.mode !== 'create' && !plan.frames.length)) {
            item.state = 'failed'
            item.message = plan?.reason || '没有可用的封面方案，未发起生图'
            continue
          }
          guard(
            plan.mode === 'create' ? !plan.frames.length : plan.frames.length <= maxCoverImages,
            '封面方案与参考图不一致',
          )
          const inputs: CoverInput[] = []
          for (const { at, jpeg, role } of plan.frames) {
            const existing = inputs.find((v) => v.at === at)
            if (existing) {
              existing.role += '。' + role
              continue
            }
            const base = plan.mode === 'frame' && !inputs.length
            inputs.push({
              id: store(at, jpeg),
              at,
              source: base,
              role: (base ? '底图，保留指定瞬间。' : '原帧，重新构图。') + (role || '保留主体细节'),
            })
          }
          const frames = inputs.map(({ at, id }) => ({ at: at!, id }))
          for (const { at, portrait, role } of plan.frames) {
            if (
              !portrait ||
              inputs.length >= maxCoverImages ||
              inputs.some((v) => v.portrait === portrait.role)
            )
              continue
            guard(cast, '未开启本片定妆参考')
            guard(
              frames.some((f) => f.at === at),
              '定妆照缺少对应原帧',
            )
            inputs.push({
              id: store(portrait.jpeg, portrait.jpeg),
              source: false,
              portrait: portrait.role,
              role:
                portrait.role +
                '的已确认定妆照，仅补充「' +
                role.split('，')[0] +
                '」的五官细节，妆造以该角色原帧为准',
            })
          }
          item.inputs = inputs
          refs.set(
            item,
            inputs.map((input) => source(project, film, input.id)),
          )
          const { mode, summary, concept, reason, reviewed, headline } = plan
          item.selection = { mode, summary, concept, frames, reason, reviewed, headline }
          item.sent = coverPrompt({ ...item, headline }, item.channel, {
            ...plan,
            roles: inputs.map((r) => r.role),
          })
          item.state = 'queued'
          item.message = '已完成封面设计，等待 ImageGen'
        }
        save(file, this.history(project))
        saved = true
      } catch (e) {
        for (const item of pending()) {
          delete item.selection
          delete item.inputs
          item.sent = ''
          item.state = 'failed'
          item.message = failure(signal.aborted ? signal.reason : e)
        }
        if (this.file(project) === file) save(file, this.history(project))
      } finally {
        for (const item of items) this.watching.delete(item)
        if (!saved) for (const name of staged) fs.rmSync(name, { force: true })
      }
    })
    void job.finally(release).catch(() => {})
  }
  start(a: Start) {
    const { project, film, channels, batch } = a
    const p = findProject(project)
    this.authorize(p)
    guard(p.rev === a.filmRevision, '成片版本已更新，请刷新后重试')
    const list = this.history(project)
    let reference = a.reference
    let originals: CoverInput[] = []
    let biliRatio = a.biliRatio ?? '4:3'
    if (a.revise) {
      const prev = list.find(
        (item) => item.id === a.revise && item.film === film && item.channel === channels[0],
      )
      guard(prev?.state === 'ready' && prev.choice, '请选择本作品、本平台的已完成候选图')
      reference = prev.choice.id
      // Always return to the original stills on edits, not a chain of generated faces.
      originals = (prev.inputs ?? [])
        .filter((v) => v.at != null || v.portrait)
        .map((v) => ({
          ...v,
          source: false,
          role:
            v.at != null
              ? '原片外观参考。' +
                v.role.replace(/^(底图，保留指定瞬间。|原帧，重新构图。|原片外观参考。)/, '')
              : v.role,
        }))
      biliRatio = prev.biliRatio ?? (prev.choice.framing?.ratio === '16:9' ? '16:9' : '4:3')
    }
    const before = source(project, film, reference)
    const manual: CoverInput[] = reference
      ? [{ id: reference, source: true, role: a.revise ? '待修改的封面' : '封面构图参考' }, ...originals]
      : []
    const fixed = manual.map((input) => source(project, film, input.id))
    guard(!list.some((v) => v.batch === batch), '这批封面请求已受理，请查看进度')
    guard(
      !list.some((v) => v.film === film && channels.includes(v.channel) && designing(v)),
      '所选平台已有封面排队或生成中',
    )
    const items = channels.map(
      (channel): CoverDesign => ({
        id: id(),
        batch,
        film,
        channel,
        biliRatio: channel === 'bilibili' ? biliRatio : undefined,
        reference,
        watchFilm: a.watchFilm,
        useCast: a.useCast,
        inputs: a.watchFilm ? undefined : manual,
        revise: a.revise,
        prompt: a.prompt,
        headline: a.headline,
        sent: a.watchFilm ? '' : coverPrompt({ ...a, biliRatio }, channel),
        created: now(),
        state: 'queued',
        message: a.watchFilm ? '排队等待看原片' : '等待 ImageGen',
      }),
    )
    const file = this.file(project)
    const next = [...items, ...list]
    save(file, next)
    this.cache.set(file, next)
    const refs = new Map<CoverDesign, Snapshot[]>()
    if (a.watchFilm) this.inspectBatch(a, items, before, refs)
    for (const item of items) {
      const release = holdProject(project)
      const persist = () => save(file, this.history(project))
      const done = this.worker.scheduleVision(item.id, project, async (signal, render, authorized) => {
        if (!designing(item)) return
        const selected = item.watchFilm ? refs.get(item) : fixed
        const inputs = item.inputs
        const check = () => {
          const current = authorized()
          guard(designing(item) && file === this.file(project), '项目或任务已变化')
          verify(project, film, reference, before)
          guard(inputs && selected && inputs.length === selected.length, '生图参考已变化')
          for (const [i, ref] of selected.entries()) verify(project, film, inputs[i].id, ref)
          if (item.watchFilm) {
            guard(item.sent && item.selection, '未完成封面设计，未发起生图')
            if (item.useCast) guard(current.rev === a.filmRevision, '项目已变化，请重新确认成片与定妆')
            guard(
              inputs.filter((v) => v.at != null).length === item.selection.frames.length &&
                (item.selection.mode === 'create' ? selected.length === 0 : item.selection.frames.length > 0),
              '参考图与方案不一致，未发起生图',
            )
          }
          return current
        }
        const staged: string[] = []
        let keep = false
        try {
          check()
          guard(inputs && selected, '没有可用的生图输入')
          item.state = 'generating'
          item.message = '正在连接本机 Codex'
          persist()
          const result = await render(
            {
              prompt: item.sent,
              refs: selected.map((ref, index) => ({
                path: ref.cover!,
                source: inputs[index].source,
                role: inputs[index].role,
              })),
            },
            signal,
            (stage) => {
              if (designing(item)) item.message = stage
            },
          )
          const current = check()
          if (result.prompt && result.prompt !== item.sent) item.revisedPrompt = result.prompt.slice(0, 12000)
          item.message = '正在处理封面尺寸'
          const dir = coverFolder(project),
            ratio = ratioFor(item.channel, item.biliRatio)
          const choice = await withImageSource(current, result, async (src) => {
            const original = await convertCover(dir, src, staged)
            check()
            const cropped = await convertCover(dir, src, staged, coverSizes[ratio])
            return { id: cropped, original, framing: { ratio, x: 0.5, y: 0.5, zoom: 1 } }
          })
          check()
          if (inputs.some((v) => v.at != null)) {
            item.state = 'reviewing'
            item.message = 'Codex 正在对照参考图检查主体和裁切'
            persist()
            let review: CoverDesign['review']
            try {
              review = await this.review(
                item,
                selected.map((s) => s.cover!),
                path.join(dir, choice.id + '.jpg'),
                signal,
              )
            } catch {
              review = {
                status: 'uncertain',
                summary: '自动复核未完成，已保留候选图，请对照原片检查。',
                correction: '',
              }
            }
            check()
            item.review = review
          }
          item.choice = choice
          item.state = 'ready'
          item.message = item.review?.status === 'changes' ? '已生成，建议核对差异' : '已生成，待选用'
          persist()
          keep = true
        } catch (e) {
          if (item.state === 'cancelled') return
          delete item.choice
          item.state = 'failed'
          item.message = failure(signal.aborted ? signal.reason : e)
          persist()
        } finally {
          if (!keep) for (const filename of staged) fs.rmSync(filename, { force: true })
          log('worker', 'ImageGen 封面', item.channel + ' · ' + item.state + ' · ' + item.id, project)
        }
      })
      void done.finally(release).catch(() => {})
    }
    return { batch, count: items.length }
  }
}
