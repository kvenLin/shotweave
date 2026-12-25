import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import type { uiOnly } from './contracts'
import { id, now, ensure, guard, save, read, dirOf, under, projects, findProject } from './base'
import { holdProject } from './project-manager'
import { filmFile } from './films'
import type { LibraryItem } from './types'
import { CreatorBrowser } from './creator'
import {
  channels,
  coverSlots,
  type CoverSlot,
  type CoverChoice,
  blocked,
  composePost,
  newDraft,
  held,
  ongoing,
  sites,
  type Channel,
  type Draft,
  type Publication,
  type PublishSummary,
  type Report,
  type Preview,
  type Step,
} from './publication'

type Request<K extends keyof typeof uiOnly> = z.infer<(typeof uiOnly)[K]>
type Journal = { drafts: Record<string, { revision: number; draft: Draft }>; history: Publication[] }
type Snapshot = {
  file: string
  stamp: string
  cover?: string
  coverStamp?: string
  coverWide?: string
  wideStamp?: string
}
type Permit = Preview & {
  project: string
  film: string
  sources: Map<Channel, Snapshot>
  filmRevision: number
  dir: string
}
type Item = {
  task: Publication
  source: Snapshot
  account?: string
  ctrl: AbortController
  release: () => void
}
type Driver = Pick<CreatorBrowser, 'browser' | 'connect' | 'status' | 'send' | 'focus' | 'hasWindow'>

function stamp(file: string) {
  const stat = fs.lstatSync(file, { bigint: true })
  guard(stat.isFile() && stat.size > 0, '文件不可用')
  return [stat.size, stat.ino, stat.mtimeNs, stat.ctimeNs].join('-')
}
export function coverFolder(project: string) {
  const dir = dirOf(project)
  const out = ensure(path.join(dir, 'publication-covers'))
  guard(under(out, dir) && !fs.lstatSync(out).isSymbolicLink(), '请检查封面目录')
  return out
}
export function coverFile(project: string, cover: string) {
  guard(/^[a-f0-9-]{36}$/.test(cover), '封面编号无效')
  const file = path.join(coverFolder(project), cover + '.jpg')
  stamp(file)
  return file
}
export function source(project: string, film: string, coverId?: string, wideId?: string): Snapshot {
  const p = findProject(project)
  guard(!p.exports.find((v) => v.id === film)?.archived, '请先取消归档')
  const file = filmFile(p, film)
  const cover = coverId && coverFile(project, coverId)
  const coverWide = wideId && coverFile(project, wideId)
  return {
    file,
    stamp: stamp(file),
    cover,
    coverStamp: cover && stamp(cover),
    coverWide,
    wideStamp: coverWide && stamp(coverWide),
  }
}
export function verify(
  project: string,
  film: string,
  cover: string | undefined,
  snapshot: Snapshot,
  wideId?: string,
) {
  guard(
    JSON.stringify(source(project, film, cover, wideId)) === JSON.stringify(snapshot),
    '成片或封面已变化，请重新预览',
  )
}
function openJournal(file: string) {
  const book = read<Journal>(file, { drafts: {}, history: [] })
  let dirty = false
  for (const t of book.history) {
    if (!ongoing(t.step)) continue
    // Never replay a request just because the local process was restarted.
    if (t.step === 'submitting') {
      t.step = 'unknown'
      t.message = '服务已中断，提交结果待核对'
    } else if (t.step === 'queued' || t.step === 'opening') {
      t.step = 'cancelled'
      t.message = '服务已中断，未上传'
    } else {
      t.step = 'attention'
      t.message = '服务已中断，请先检查平台草稿'
    }
    t.updated = now()
    dirty = true
  }
  if (dirty) save(file, book)
  return book
}
export class Publisher {
  private books = new Map<string, Journal>()
  private permits = new Map<string, Permit>()
  private waiting: Item[] = []
  private running = new Map<string, Item>()
  constructor(private driver: Driver = new CreatorBrowser()) {}
  get busy() {
    return this.waiting.length > 0 || this.running.size > 0
  }
  get hasWindow() {
    return this.driver.hasWindow
  }
  private file(project: string) {
    return path.join(dirOf(project), 'publications.json')
  }
  private book(project: string) {
    const file = this.file(project)
    let journal = this.books.get(file)
    if (!journal) {
      journal = openJournal(file)
      this.books.set(file, journal)
    }
    return journal
  }
  private persist(project: string, journal: Journal) {
    save(this.file(project), journal)
    this.books.set(this.file(project), journal)
  }
  summary(): PublishSummary[] {
    const out: PublishSummary[] = []
    for (const [key] of projects) {
      const seen = new Set<string>()
      try {
        for (const t of this.book(key).history) {
          const k = t.film + '/' + t.post.channel
          if (seen.has(k)) continue
          seen.add(k)
          out.push({ project: key, film: t.film, channel: t.post.channel, step: t.step, updated: t.updated })
        }
      } catch {
        /* A damaged journal must not prevent other projects opening. */
      }
    }
    return out
  }
  private accounts() {
    return Object.fromEntries(channels.map((c) => [c, { ...this.driver.status(c) }])) as Report['accounts']
  }
  private checkTargets(j: Journal, film: string, targets: Channel[]) {
    for (const channel of targets) {
      const previous = j.history.find((t) => t.film === film && t.post.channel === channel)
      guard(
        !previous || !blocked(previous.step),
        sites[channel].short + ' 已在处理、待核实或已提交。请先检查发布记录。',
      )
    }
  }
  coverInfo(project: string, film: string) {
    const saved = this.book(project).drafts[film]
    const covers: Partial<Record<CoverSlot | 'shared', string | null>> = {}
    if (saved?.draft.cover) covers.shared = saved.draft.cover
    for (const c of coverSlots) {
      const custom = saved?.draft.covers?.[c]
      if (custom !== undefined) covers[c] = custom?.id ?? null
    }
    return { coverRevision: saved?.revision ?? 0, covers }
  }
  applyCovers(
    item: LibraryItem,
    revision: number,
    files: Partial<Record<CoverSlot | 'shared', CoverChoice>>,
    replace: boolean,
  ) {
    const { project, id: film } = item
    guard(!item.archived && item.available, '请选择未归档且文件可用的作品')
    const current = this.book(project).drafts[film]
    guard((current?.revision ?? 0) === revision, '封面或文案已更新，请重新读取作品库')
    const draft = structuredClone(current?.draft ?? newDraft(item))
    if (files.shared) {
      guard(replace || !draft.cover, '已有共用封面，替换前请确认')
      draft.cover = files.shared.id
    }
    for (const c of coverSlots) {
      if (!files[c]) continue
      const label = c === 'bilibiliWide' ? 'B站 16:9' : sites[c].short
      guard(replace || draft.covers?.[c] === undefined, label + ' 已单独设置封面，请先确认替换')
      draft.covers ??= {}
      draft.covers[c] = files[c]
    }
    this.prepare({ project, film, revision, draft })
    return this.coverInfo(project, film)
  }
  private prepare(a: Request<'publish_save'>, filmRevision?: number) {
    const { project, film, draft, revision } = a
    const j = this.book(project)
    guard((j.drafts[film]?.revision ?? 0) === revision, '其他窗口已修改文案，请重新打开发布面板')
    if (draft.cover) coverFile(project, draft.cover)
    for (const choice of Object.values(draft.covers ?? {})) {
      if (choice) coverFile(project, choice.id)
      if (choice?.original) coverFile(project, choice.original)
    }
    const plans = draft.channels.map((c) => composePost(draft, c))
    const sources = new Map<Channel, Snapshot>()
    if (filmRevision != null) {
      guard(findProject(project).rev === filmRevision, '作品已更新，请核对最新版本')
      guard(plans.length, '请至少选择一个平台')
      for (const plan of plans)
        guard(!plan.errors.length, sites[plan.post.channel].short + ' · ' + plan.errors.join('、'))
      guard(this.driver.browser, '未检测到 Chrome 或 Edge，可从官方创作页手动投稿')
      this.checkTargets(j, film, draft.channels)
      for (const { post } of plans)
        sources.set(post.channel, source(project, film, post.cover, post.coverWide))
    }
    const saved = { revision: revision + 1, draft }
    this.persist(project, { ...j, drafts: { ...j.drafts, [film]: saved } })
    for (const [key, permit] of this.permits) {
      if (permit.expires < Date.now() || (permit.project === project && permit.film === film))
        this.permits.delete(key)
    }
    if (filmRevision == null) return { revision: saved.revision }
    const preview: Preview = {
      ticket: id(),
      expires: Date.now() + 600000,
      revision: saved.revision,
      plans,
      accounts: this.accounts(),
    }
    this.permits.set(preview.ticket, {
      ...preview,
      project,
      film,
      sources,
      filmRevision,
      dir: dirOf(project),
    })
    return preview
  }
  private start(a: Request<'publish_start'>) {
    const { project, film, ticket } = a
    const permit = this.permits.get(ticket)
    guard(
      permit &&
        a.confirm &&
        permit.project === project &&
        permit.film === film &&
        permit.dir === dirOf(project),
      '这份确认已失效，请重新核对',
    )
    this.permits.delete(ticket)
    guard(permit.expires > Date.now(), '已超过十分钟，请重新核对')
    const book = this.book(project)
    guard(
      book.drafts[film]?.revision === permit.revision && findProject(project).rev === permit.filmRevision,
      '文案或作品已变化，请重新核对',
    )
    for (const { post } of permit.plans)
      verify(project, film, post.cover, permit.sources.get(post.channel)!, post.coverWide)
    this.checkTargets(
      book,
      film,
      permit.plans.map((v) => v.post.channel),
    )
    const batch = id()
    const tasks = permit.plans.map(
      ({ post }): Publication => ({
        id: id(),
        batch,
        film,
        project,
        post,
        step: 'queued',
        message: '等待打开创作页',
        created: now(),
        updated: now(),
      }),
    )
    this.persist(project, { ...book, history: [...tasks, ...book.history] })
    for (const task of tasks)
      this.waiting.push({
        task,
        source: permit.sources.get(task.post.channel)!,
        account: permit.accounts[task.post.channel].label,
        ctrl: new AbortController(),
        release: holdProject(project),
      })
    setImmediate(() => this.pump())
    return { batch }
  }
  private update(task: Publication, step: Step, message: string) {
    const before = { ...task }
    Object.assign(task, { step, message, updated: now() })
    try {
      this.persist(task.project, this.book(task.project))
    } catch (err) {
      Object.assign(task, before)
      throw err
    }
  }
  private pump() {
    // Two independent creator pages may upload concurrently. Never compete for one account's form.
    while (this.running.size < 2) {
      const busy = [...this.running.values()].map((v) => v.task.post.channel)
      const index = this.waiting.findIndex((t) => !busy.includes(t.task.post.channel))
      if (index < 0) return
      const item = this.waiting.splice(index, 1)[0]
      this.running.set(item.task.id, item)
      void this.process(item).finally(() => {
        this.running.delete(item.task.id)
        item.release()
        setImmediate(() => this.pump())
      })
    }
  }
  private async process(item: Item) {
    const { task, source, ctrl, account } = item,
      { project, film, post } = task
    let fileChanged = false
    const check = () => {
      ctrl.signal.throwIfAborted()
      try {
        verify(project, film, post.cover, source, post.coverWide)
      } catch (error) {
        fileChanged = true
        throw error
      }
    }
    const progress = (step: Step, message: string) => {
      ctrl.signal.throwIfAborted()
      guard(ongoing(task.step), '任务已结束')
      this.update(task, step, message)
    }
    try {
      check()
      progress('opening', '正在打开官方创作页')
      await this.driver.send({
        id: task.id,
        post,
        file: source.file,
        cover: source.cover,
        coverWide: source.coverWide,
        signal: ctrl.signal,
        verify: check,
        progress,
        account,
      })
      if (ongoing(task.step)) throw Error('missing receipt')
    } catch {
      if (!ongoing(task.step)) return
      const state =
        task.step === 'submitting'
          ? 'unknown'
          : task.step === 'opening' || task.step === 'queued'
            ? ctrl.signal.aborted
              ? 'cancelled'
              : 'failed'
            : 'attention'
      const message = {
        unknown: '提交后连接中断，请先在官网查稿件，避免重复发布',
        failed: fileChanged
          ? '成片或封面已变化或无法读取，未选择文件。请重新预览后再试'
          : '核对创作页时中断，未选择文件。请检查投稿窗口或刷新后重试',
        cancelled: '已停止，未选择文件',
        attention: '自动操作停止，文件可能已上传，请查看官网草稿',
      }[state]
      try {
        this.update(task, state, message)
      } catch {
        Object.assign(task, { step: state, message: '写入发布记录失败，请到平台核对' })
      }
    }
  }
  private async action(a: Request<'publish_action'>) {
    const j = this.book(a.project)
    const t = j.history.find((v) => v.film === a.film && v.id === a.id)
    guard(t, '发布记录不存在')
    if (a.action === 'view' || a.action === 'manage') {
      await this.driver.focus(t.id, t.post.channel, a.action === 'manage')
      return { ok: true }
    }
    if (a.action === 'cancel') {
      guard(ongoing(t.step) && t.step !== 'submitting', '已进入提交或已结束，无法撤回')
      const index = this.waiting.findIndex((v) => v.task.id === t.id)
      if (index >= 0) {
        this.update(t, 'cancelled', '已停止，未发起上传')
        this.waiting.splice(index, 1)[0].release()
      } else this.running.get(t.id)?.ctrl.abort()
    } else {
      guard(held(t.step) && a.confirm, '只有待接手或待核实的记录可手工确认')
      guard(
        j.history.find((x) => x.film === t.film && x.post.channel === t.post.channel)?.id === t.id,
        '有较新的记录，请刷新',
      )
      this.update(
        t,
        a.action === 'sent' ? 'manual' : 'withdrawn',
        a.action === 'sent' ? '由本人确认已在官网提交' : '本人已核实未发，可重新准备',
      )
    }
    return { ok: true }
  }
  async invoke(name: string, a: Request<'publish_state'> & Record<string, any>) {
    if (name === 'publish_connect') {
      guard(this.driver.browser, '请先安装 Chrome 或 Edge')
      void this.driver.connect(a.channel).catch(() => {})
      return { ok: true }
    }
    const p = findProject(a.project)
    guard(
      p.exports.some((v) => v.id === a.film),
      '作品不存在，请重新选择',
    )
    switch (name) {
      case 'publish_state': {
        const book = this.book(a.project),
          saved = book.drafts[a.film]
        return {
          draft: saved?.draft,
          revision: saved?.revision || 0,
          history: book.history.filter((v) => v.film === a.film),
          browser: this.driver.browser,
          accounts: this.accounts(),
        } satisfies Report
      }
      case 'publish_cover': {
        const bytes = Buffer.from(a.jpeg, 'base64')
        guard(
          bytes.length >= 128 &&
            bytes.length <= 2 * 1024 * 1024 &&
            bytes.readUInt16BE(0) === 0xffd8 &&
            bytes.readUInt16BE(bytes.length - 2) === 0xffd9,
          '请选择 2 MB 以内的 JPEG 封面',
        )
        const key = id()
        fs.writeFileSync(path.join(coverFolder(p.id), key + '.jpg'), bytes, { flag: 'wx', mode: 0o600 })
        return { cover: key }
      }
      case 'publish_save':
        return this.prepare(a as Request<'publish_save'>)
      case 'publish_preview':
        return this.prepare(a as Request<'publish_preview'>, a.filmRevision)
      case 'publish_start':
        return this.start(a as Request<'publish_start'>)
      case 'publish_action':
        return this.action(a as Request<'publish_action'>)
      default:
        throw Error('不支持此操作')
    }
  }
}
export const publisher = new Publisher()
