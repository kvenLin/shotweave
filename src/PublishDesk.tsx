import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  Clapperboard,
  Copy as CopyIcon,
  ExternalLink,
  History,
  ImagePlus,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  Save,
  ScanLine,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import type { LibraryItem } from '../studio/types'
import {
  blocked,
  channels,
  composePost,
  coverSizes,
  chosenCover,
  coverUrl,
  held,
  lengthOf,
  newDraft,
  ongoing,
  sent,
  sites,
  splitTags,
  steps,
  coverSlot,
  ratioFor,
  type BiliRatio,
  type Channel,
  type Copy,
  type Draft,
  type Plan,
  type Preview,
  type PublishSummary,
  type Publication,
  type Report,
  type Step,
} from '../studio/publication'
import { api, Field, pad, useStudio } from './ui'
import { Overlay } from './Overlay'
import './publish.css'
import { BiliFormats, FilmCovers, ReviewCover, renderCover } from './FilmCovers'
import { CoverGenerator } from './CoverGenerator'

function Brand({ c }: { c: Channel }) {
  return (
    <i aria-hidden="true" className={'pub-brand ' + c}>
      {c === 'bilibili' ? 'B' : c === 'douyin' ? '♪' : '书'}
    </i>
  )
}
const tone = (s: Step) => (sent(s) ? 'ok' : held(s) || s === 'failed' ? 'warn' : ongoing(s) ? 'busy' : 'rest')
export function PublicationDots({ rows }: { rows: PublishSummary[] }) {
  if (!rows.length) return null
  return (
    <span className="pub-dots">
      {rows.map((t) => (
        <span key={t.channel} className={tone(t.step)} title={sites[t.channel].name + ' · ' + steps[t.step]}>
          <i />
          {sites[t.channel].short}
        </span>
      ))}
    </span>
  )
}
export function PublishButton({
  film,
  open,
}: {
  film: LibraryItem
  open: (records: boolean, coverFirst?: boolean) => void
}) {
  const { state } = useStudio()
  const rows = state.publications?.filter((t) => t.project === film.project && t.film === film.id) ?? []
  return (
    <>
      {!film.archived && (
        <button className="primary" disabled={!film.available} onClick={() => open(false)}>
          <Send />
          多平台发布
        </button>
      )}
      {!film.archived && (
        <button
          disabled={!film.available}
          onClick={() => open(false, true)}
          title="用 ImageGen 按平台生成封面，无需登录发布平台"
        >
          <Sparkles />
          生成封面
        </button>
      )}
      {!!rows.length && (
        <button onClick={() => open(true)}>
          <History />
          发布记录 · {rows.length}
        </button>
      )}
    </>
  )
}
function CopyButton({ value, children }: { value: string; children: ReactNode }) {
  const { notify } = useStudio()
  return (
    <button
      className="link"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          notify('已复制')
        } catch {
          notify('剪贴板不可用，请手动复制')
        }
      }}
    >
      <CopyIcon />
      {children}
    </button>
  )
}
function FinalText({ post }: { post: Plan['post'] }) {
  return (
    <div className="pub-actual">
      <strong>{post.title}</strong>
      {post.body && <p>{post.body}</p>}
      {post.channel === 'bilibili' && (
        <p>
          {post.tags.map((v) => '#' + v).join('　')}　·　
          {post.rights === 'original' ? '自制' : '官网确认稿件类型'}　·　{post.category || '官网选区'}
        </p>
      )}
      <div className="pub-line">
        <CopyButton value={post.title}>复制标题</CopyButton>
        {post.body && <CopyButton value={post.body}>复制正文</CopyButton>}
        {post.tags.length > 0 && <CopyButton value={post.tags.join(',')}>复制标签</CopyButton>}
      </div>
    </div>
  )
}
function Records({
  report,
  run,
}: {
  report: Report
  run: (t: Publication, action: string) => Promise<void>
}) {
  return (
    <div className="pub-history">
      {report.history.map((t, i) => (
        <section key={t.id} className="pub-review">
          <div className="pub-line">
            <Brand c={t.post.channel} />
            <b>{sites[t.post.channel].name}</b>
            <span className={'pub-status ' + tone(t.step)}>
              {ongoing(t.step) && <LoaderCircle className="pub-spin" />}
              {steps[t.step]}
            </span>
            <small>{new Date(t.updated).toLocaleString('zh-CN', { hour12: false })}</small>
          </div>
          <p>{t.message}</p>
          <div className="pub-line">
            {ongoing(t.step) && t.step !== 'submitting' && (
              <button onClick={() => run(t, 'cancel')}>
                <Square />
                停止自动操作
              </button>
            )}
            {t.step === 'failed' && (
              <button onClick={() => run(t, 'view')}>
                <ExternalLink />
                查看官网
              </button>
            )}
            {held(t.step) && (
              <>
                <button onClick={() => run(t, 'view')}>
                  <ExternalLink />
                  回到官网
                </button>
                <button onClick={() => run(t, 'sent')}>
                  <Check />
                  已在官网提交
                </button>
                <button className="link" onClick={() => run(t, 'notSent')}>
                  确认未发
                </button>
              </>
            )}
            {(sent(t.step) || held(t.step)) && (
              <button className="link" onClick={() => run(t, 'manage')}>
                内容管理 <ExternalLink />
              </button>
            )}
            {(t.step === 'failed' || t.step === 'cancelled' || t.step === 'withdrawn') &&
              !report.history.slice(0, i).some((v) => v.post.channel === t.post.channel) && (
                <button onClick={() => run(t, 'retry')}>
                  <RefreshCw />
                  仅重试{sites[t.post.channel].short}
                </button>
              )}
          </div>
          <details>
            <summary>{t.post.title}</summary>
            <FinalText post={t.post} />
            <ReviewCover project={t.project} post={t.post} />
          </details>
        </section>
      ))}
    </div>
  )
}

async function jpeg(src: HTMLVideoElement | ImageBitmap) {
  const w = 'videoWidth' in src ? src.videoWidth : src.width
  const h = 'videoHeight' in src ? src.videoHeight : src.height
  if (!w || !h) throw Error('请在视频加载后截取封面')
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1920 / Math.max(w, h))
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('浏览器无法读取封面')
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  const content = canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
  if (!content || content.length > 2796204) throw Error('封面超过 2 MB，请选较小图片')
  return content
}
async function saveCover(
  film: LibraryItem,
  video: React.RefObject<HTMLVideoElement | null>,
  file?: File,
): Promise<string> {
  if (file && (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 ** 2))
    throw Error('请选择 20 MB 以内的 JPG、PNG 或 WebP 图片')
  video.current?.pause()
  const src = file ? await createImageBitmap(file) : video.current!
  let data
  try {
    data = await jpeg(src)
  } finally {
    if ('close' in src) src.close()
  }
  const r = await api('publish_cover', { project: film.project, film: film.id, jpeg: data })
  return r.cover
}
function PreviewFilm({
  video,
  film,
  draft,
  channel,
  biliRatio,
  edit,
  cover,
  disabled,
  wait,
}: {
  video: React.RefObject<HTMLVideoElement | null>
  film: LibraryItem
  draft: Draft
  channel?: Channel
  biliRatio: BiliRatio
  edit: boolean
  cover: (id?: string) => void | Promise<void>
  disabled: boolean
  wait: (pending: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const { notify } = useStudio()
  const current = channel ? chosenCover(draft, channel, biliRatio) : draft.cover
  const capture = async (file?: File) => {
    wait(true)
    try {
      await cover(await saveCover(film, video, file))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      wait(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <div className="pub-film">
      <div className="pub-line">
        <Clapperboard />
        <b className="ell">{film.label || film.projectTitle}</b>
        <small>V{pad(film.version)}</small>
      </div>
      <video controls preload="metadata" ref={video} src={'/film/' + film.project + '/' + film.id} />
      <div className="pub-line">
        <small>
          {film.width} × {film.height}　·　{film.duration.toFixed(1)} 秒　·　
          {(film.bytes / 1048576).toFixed(1)} MB
        </small>
        <CopyButton value={film.path}>路径</CopyButton>
      </div>
      {edit && (
        <div className="pub-line art-caption">
          <b>
            {channel
              ? sites[channel].short + (channel === 'bilibili' ? ' ' + biliRatio + ' ' : '') + '专用封面'
              : '共用封面'}
          </b>
          <small>{channel ? '只改这个平台' : '单独设置的版本会保留'}</small>
        </div>
      )}
      {edit && current && (
        <div className="pub-line pub-thumb">
          <img alt="使用中的封面" src={coverUrl(film.project, current)} />
          <a download="cover.jpg" href={coverUrl(film.project, current)}>
            保存封面
          </a>
          {edit && (
            <button aria-label="移除封面" className="icon" disabled={disabled} onClick={() => cover()}>
              <X />
            </button>
          )}
        </div>
      )}
      {edit && (
        <div className="pub-line pub-pick">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void capture(f)
            }}
          />
          <button disabled={disabled} onClick={() => input.current?.click()}>
            <ImagePlus />
            {current ? '替换封面' : '上传封面'}
          </button>
          <button disabled={disabled} onClick={() => capture()}>
            <ScanLine />
            当前帧
          </button>
        </div>
      )}
    </div>
  )
}
function CopyFields({
  d,
  channel,
  update,
}: {
  d: Draft
  channel?: Channel
  update: (v: Partial<Draft>) => void
}) {
  const override = channel && d.overrides[channel]
  const effective = {
    title: override?.title ?? d.title,
    body: override?.body ?? d.body,
    tags: override?.tags ?? d.tags,
  }
  const plan = channel ? composePost(d, channel) : undefined
  const inherited = d.channels.filter((c) => d.overrides[c]?.title === undefined)
  const limit = channel ? sites[channel].limit : Math.min(80, ...inherited.map((c) => sites[c].limit))
  const set = (k: keyof Copy, value: string) => {
    if (channel) update({ overrides: { ...d.overrides, [channel]: { ...override, [k]: value } } })
    else update({ [k]: value })
  }
  const n = lengthOf(effective.title)
  return (
    <div className="pub-fields">
      <div className="pub-line">
        <span>{channel ? '单独修改的字段不再跟随共用文案' : '修改后同步到没有单独编辑的字段'}</span>
        {channel && override && (
          <button
            className="link"
            onClick={() => update({ overrides: { ...d.overrides, [channel]: undefined } })}
          >
            <RefreshCw />
            恢复共用
          </button>
        )}
      </div>
      <label>
        <span className="pub-line">
          标题 {override?.title !== undefined ? '· 单独设置' : ''}
          <span className={n > limit ? 'warn' : ''}>
            {n} / {limit}
            {!channel && inherited.length ? ' · 共用标题上限' : ''}
          </span>
        </span>
        <input
          aria-label="发布标题"
          placeholder="写一句观众想点开的标题"
          maxLength={200}
          value={effective.title}
          onChange={(e) => set('title', e.target.value)}
        />
      </label>
      <label>
        <span className="pub-line">
          简介 {override?.body !== undefined ? '· 单独设置' : ''}
          <span>{lengthOf(effective.body)} 字</span>
        </span>
        <textarea
          aria-label="发布简介"
          rows={4}
          value={effective.body}
          maxLength={4000}
          placeholder="介绍这条视频，或补充幕后制作过程"
          onChange={(e) => set('body', e.target.value)}
        />
      </label>
      <label>
        <span className="pub-line">
          标签 {override?.tags !== undefined ? '· 单独设置' : ''}
          <span>{splitTags(effective.tags).length} / 10</span>
        </span>
        <input
          aria-label="发布标签"
          placeholder="用空格、逗号或 # 分隔"
          value={effective.tags}
          maxLength={500}
          onChange={(e) => set('tags', e.target.value)}
        />
      </label>
      {channel === 'bilibili' && <BiliOptions d={d} update={update} />}
      {plan && (
        <details>
          <summary>查看实际文案</summary>
          <FinalText post={plan.post} />
        </details>
      )}
    </div>
  )
}
function BiliOptions({ d, update }: { d: Draft; update: (v: Partial<Draft>) => void }) {
  return (
    <div className="pub-options">
      <Field name="B站稿件类型">
        <select value={d.rights} onChange={(e) => update({ rights: e.target.value as Draft['rights'] })}>
          <option value="manual">到官网选，手动提交</option>
          <option value="original">本人确认是自制稿件</option>
        </select>
      </Field>
      <Field name="B站分区">
        <input
          value={d.category}
          maxLength={36}
          placeholder="填写分区名称，留空手选"
          onChange={(e) => update({ category: e.target.value })}
        />
      </Field>
    </div>
  )
}
type View = 'edit' | 'review' | 'history'
export function PublishDesk({
  film,
  initialRecords,
  coverFirst,
  close,
}: {
  film: LibraryItem
  initialRecords: boolean
  coverFirst?: boolean
  close: () => void
}) {
  const { read, ask, notify, refresh } = useStudio()
  const video = useRef<HTMLVideoElement>(null)
  const target = { project: film.project, film: film.id }
  const [view, setView] = useState<View>(initialRecords ? 'history' : 'edit')
  const [report, reportTo] = useState<Report>()
  const [draft, change] = useState<Draft>()
  const [revision, setRev] = useState(0)
  const [channel, choose] = useState<Channel>()
  const [biliRatio, setBiliRatio] = useState<BiliRatio>('4:3')
  const manualRatio = useRef(false)
  // Choosing art formats must not change where a draft will be posted.
  const [formats, selectFormats] = useState<Channel[]>(['bilibili'])
  const manualFormats = useRef(false)
  const originalFormats = useRef<Channel[]>(['bilibili'])
  const heading = coverFirst ? '生成作品封面' : '多平台发布'
  const [preview, show] = useState<Preview>()
  const [dirty, mark] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fault] = useState('')
  const first = useRef(true),
    seq = useRef(0)
  async function load() {
    const n = ++seq.current
    try {
      const current: Report = await api('publish_state', target)
      if (n !== seq.current) return
      reportTo(current)
      fault('')
      if (first.current) {
        first.current = false
        const stored = current.draft || newDraft(film)
        const allowed = channels.filter(
          (c) => !blocked(current.history.find((v) => v.post.channel === c)?.step || 'withdrawn'),
        )
        if (coverFirst) {
          const last = current.designs?.[0]
          const recent = current.designs
            ?.filter((item) => item.batch === last?.batch)
            .map((item) => item.channel)
          originalFormats.current = recent?.length
            ? recent
            : stored.channels.length
              ? stored.channels
              : ['bilibili']
          selectFormats(originalFormats.current)
          change(stored)
        } else {
          change({ ...stored, channels: stored.channels.filter((c) => allowed.includes(c)) })
          if (!allowed.length) setView('history')
        }
        setRev(current.revision)
      }
    } catch (e) {
      fault((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
    const cycle = window.setInterval(load, 2300)
    return () => {
      seq.current++
      clearInterval(cycle)
    }
  }, [film.id])
  const stale = !!report && report.revision > revision
  function acceptLatest() {
    if (!report?.draft) return
    const channels = report.draft.channels.filter(
      (c) => !blocked(report.history.find((t) => t.post.channel === c)?.step || 'withdrawn'),
    )
    change(coverFirst ? report.draft : { ...report.draft, channels })
    if (!coverFirst && channel && !channels.includes(channel)) choose(undefined)
    if (view === 'review') setView('edit')
    show(undefined)
    mark(false)
    setRev(report.revision)
  }
  useEffect(() => {
    if (stale && !busy && !dirty) acceptLatest()
  }, [report, stale, busy, dirty])
  const leave = async () => {
    if (busy) return
    if (dirty && draft) {
      const result = await read('publish_save', { ...target, draft, revision })
      if (
        !result &&
        !(await ask('文案未保存', '其他窗口可能已修改这份草稿。确认放弃本次改动并关闭？', '放弃改动', true))
      )
        return
    }
    close()
  }
  if (!report || !draft)
    return (
      <Overlay title={heading} wide onClose={close}>
        <p>{error || '载入作品与发布记录…'}</p>
      </Overlay>
    )
  const update = (values: Partial<Draft>) => {
    mark(true)
    change({ ...draft, ...values })
    show(undefined)
  }
  const latest = (c: Channel) => report.history.find((t) => t.post.channel === c)?.step
  const locked = (c: Channel) => blocked(latest(c) || 'withdrawn')
  const allowed = channels.filter((c) => !locked(c))
  const plans = draft.channels.map((c) => composePost(draft, c))
  const problem = plans.find((v) => v.errors.length > 0)
  const toggle = (c: Channel) => {
    const added = draft.channels.includes(c) ? draft.channels.filter((x) => x !== c) : [...draft.channels, c]
    if (channel && !added.includes(channel)) choose(undefined)
    update({ channels: added })
  }
  const working = async (task: () => Promise<void>) => {
    if (busy) return
    wait(true)
    try {
      await task()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const save = (check: boolean) =>
    working(async () => {
      const args = { ...target, revision, draft }
      const response = await api(
        check ? 'publish_preview' : 'publish_save',
        check ? { ...args, filmRevision: film.projectRevision } : args,
      )
      setRev(response.revision)
      mark(false)
      if (check) {
        show(response)
        setView('review')
      } else notify('已保存到本机，未上传视频')
    })
  const confirm = () =>
    working(async () => {
      if (!preview) return
      const r = await read('publish_start', { ...target, ticket: preview.ticket, confirm: true })
      show(undefined)
      if (r) {
        setView('history')
        choose(undefined)
        change({ ...draft, channels: [] })
      } else setView('edit')
      await Promise.all([load(), refresh()])
    })
  const action = (t: Publication, action: string) =>
    working(async () => {
      if (action === 'retry') {
        const x = t.post
        if (
          dirty &&
          !(await ask(
            '使用上一次的投稿内容？',
            '将替换本次选择的封面、发布方式和该平台的文案。其余平台的文案会保留。',
            '使用上次内容',
          ))
        )
          return
        change({
          ...draft,
          channels: [x.channel],
          covers: {
            ...draft.covers,
            [x.channel]: x.cover ? { id: x.cover } : null,
            ...(x.channel === 'bilibili'
              ? { bilibiliWide: x.coverWide ? { id: x.coverWide } : undefined }
              : {}),
          },
          mode: x.mode,
          rights: x.rights,
          category: x.category,
          ai: x.ai,
          overrides: {
            ...draft.overrides,
            [x.channel]: { title: x.title, tags: x.tags.join(' '), body: x.plainBody },
          },
        })
        mark(true)
        choose(x.channel)
        setView('edit')
        return
      }
      if (action === 'sent' || action === 'notSent') {
        const ok = await ask(
          action === 'sent' ? '记录已提交？' : '确认平台上没有这条投稿？',
          sites[t.post.channel].name +
            ' · ' +
            t.post.title +
            '。' +
            (action === 'sent'
              ? '只会更新镜织的记录。'
              : '请先核对平台内容管理并关闭旧草稿。解除锁定后可重新准备，可能产生重复投稿。'),
          action === 'sent' ? '记录已提交' : '已核实未发',
          action === 'notSent',
        )
        if (!ok) return
      }
      await api('publish_action', { ...target, id: t.id, action, confirm: true })
      await Promise.all([load(), refresh()])
    })
  const connect = (targets: Channel[]) =>
    working(async () => {
      await Promise.all(targets.map((channel) => api('publish_connect', { channel })))
      await load()
    })
  const editing = view === 'edit'
  const artDraft = coverFirst ? { ...draft, channels: formats } : draft
  const selected = draft.channels.length
  const ready =
    selected > 0 &&
    !problem &&
    !draft.channels.some(locked) &&
    !busy &&
    !error &&
    !stale &&
    !!report.browser &&
    film.available &&
    !film.archived
  const primary = draft.mode === 'submit' ? '确认并发布到 ' + selected + ' 个平台' : '确认上传并填写'
  return (
    <Overlay title={heading} wide onClose={leave}>
      <div className="pub-desk">
        {!coverFirst && (
          <div className="pub-top">
            <div className="pub-line">
              <button
                aria-pressed={view !== 'history'}
                disabled={busy || film.archived || !film.available}
                onClick={() => setView('edit')}
              >
                <Send />
                准备投稿
              </button>
              <button
                aria-pressed={view === 'history'}
                disabled={busy || !report.history.length}
                onClick={() => setView('history')}
              >
                <History />
                发布记录 {report.history.length || ''}
              </button>
            </div>
            <small>
              <ShieldCheck />
              {report.browser ? report.browser + ' 专用窗口 · 登录保留在本机' : '未检测到 Chrome 或 Edge'}
            </small>
          </div>
        )}
        {stale && dirty && (
          <div className="art-conflict">
            另一个窗口或插件更新了封面或文案，本次修改仍保留。
            <button
              className="link"
              disabled={busy}
              onClick={async () => {
                if (await ask('载入最新草稿？', '本面板未保存的改动会丢失。', '载入最新稿', true))
                  acceptLatest()
              }}
            >
              载入最新稿
            </button>
          </div>
        )}
        {error && (
          <p className="warn" role="alert">
            {error}
          </p>
        )}
        <div className="pub-main">
          <aside>
            <PreviewFilm
              video={video}
              film={film}
              draft={draft}
              channel={channel}
              biliRatio={biliRatio}
              edit={editing}
              cover={async (cover) => {
                if (!channel) return update({ cover })
                const value = !cover
                  ? null
                  : channel === 'bilibili'
                    ? await renderCover(film, cover, { ratio: biliRatio, x: 0.5, y: 0.5, zoom: 1 })
                    : { id: cover }
                update({ covers: { ...draft.covers, [coverSlot(channel, biliRatio)]: value } })
              }}
              disabled={busy}
              wait={wait}
            />
            {coverFirst ? (
              <>
                <div className="pub-line pub-subtitle">
                  <b>选择封面平台</b>
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => {
                      choose(undefined)
                      manualFormats.current = true
                      selectFormats(formats.length === channels.length ? [] : [...channels])
                    }}
                  >
                    {formats.length === channels.length ? '取消全选' : '全选'}
                  </button>
                </div>
                {channels.map((c) => {
                  const on = formats.includes(c),
                    ratio = ratioFor(c, biliRatio)
                  return (
                    <div key={c} className={'pub-target' + (on ? ' selected' : '')}>
                      <button
                        className="pub-select"
                        disabled={busy}
                        aria-label={'为' + sites[c].short + '生成封面'}
                        aria-pressed={on}
                        onClick={() => {
                          choose(undefined)
                          manualFormats.current = true
                          selectFormats(channels.filter((k) => (k === c ? !on : formats.includes(k))))
                        }}
                      >
                        <span className="pub-check">{on && <Check />}</span>
                        <Brand c={c} />
                        <span>
                          <b>{sites[c].name}</b>
                          <small>
                            {ratio} · {coverSizes[ratio].join(' × ')}
                          </small>
                        </span>
                      </button>
                    </div>
                  )
                })}
                <small>只选择封面规格，不会更改投稿平台或已发布的作品。</small>
              </>
            ) : (
              editing && (
                <>
                  <div className="pub-line pub-subtitle">
                    <b>选择平台</b>
                    {selected > 1 && report.browser && (
                      <button
                        className="link"
                        title="仅打开所选平台的官网，不上传"
                        disabled={
                          busy ||
                          draft.channels.some((c) => locked(c) || report.accounts[c].state === 'opening')
                        }
                        onClick={() => connect(draft.channels)}
                      >
                        检查所选账号
                      </button>
                    )}
                    <button
                      className="link"
                      disabled={!!busy || !allowed.length}
                      onClick={() => {
                        choose(undefined)
                        update({ channels: selected === allowed.length ? [] : allowed })
                      }}
                    >
                      {selected && selected === allowed.length ? '取消全选' : '全选可用'}
                    </button>
                  </div>
                  {channels.map((c) => {
                    const active = draft.channels.includes(c),
                      account = report.accounts[c]
                    const login =
                      account.state === 'ready'
                        ? account.label || '创作页就绪'
                        : account.state === 'opening'
                          ? '打开中…'
                          : account.state === 'login'
                            ? '请在窗口登录'
                            : account.state === 'manual'
                              ? '请检查官网'
                              : '未检查登录'
                    return (
                      <div key={c} className={'pub-target' + (active ? ' selected' : '')}>
                        <button
                          className="pub-select"
                          aria-pressed={active}
                          aria-label={'选择' + sites[c].short}
                          disabled={locked(c) || busy}
                          onClick={() => toggle(c)}
                        >
                          <span className="pub-check">{active && <Check />}</span>
                          <Brand c={c} />
                          <span>
                            <b>
                              {sites[c].name}
                              {(draft.covers?.[c] || (c === 'bilibili' && draft.covers?.bilibiliWide)) && (
                                <em className="art-attached">专用封面</em>
                              )}
                            </b>
                            <small>{locked(c) ? steps[latest(c)!] : login}</small>
                          </span>
                        </button>
                        {locked(c) ? (
                          <button className="link" onClick={() => setView('history')}>
                            查看记录
                          </button>
                        ) : report.browser ? (
                          <button
                            className="link"
                            disabled={busy || account.state === 'opening'}
                            onClick={() => connect([c])}
                          >
                            {account.state === 'ready' ? '检查账号' : '登录 / 检查'}
                          </button>
                        ) : (
                          <a href={sites[c].entry} target="_blank" rel="noreferrer">
                            打开官网
                          </a>
                        )}
                      </div>
                    )
                  })}
                  <small>
                    {report.browser
                      ? '首次使用请在专用窗口登录。检查账号只打开官网，不会上传成片。'
                      : '请安装 Chrome 或 Edge，或打开官网手动发布。'}
                  </small>
                </>
              )
            )}
            {view === 'review' && (
              <div className="pub-note">
                确认后才会向所选平台上传这条作品。每个平台以专用窗口当前账号操作。若遇到声明、验证或页面变化，会停在官网等你接手。
              </div>
            )}
            {view === 'history' && (
              <div className="pub-note">
                提交不等于通过平台审核。若结果不明确，请先在官网内容管理中核对，再手动更新这条记录。
              </div>
            )}
          </aside>
          <div className="pub-right" key={view}>
            {editing && (
              <>
                <div className="pub-tabs">
                  <button aria-pressed={!channel} onClick={() => choose(undefined)}>
                    {coverFirst ? '所选平台' : '共用文案'}
                  </button>
                  {artDraft.channels.map((c) => (
                    <button key={c} aria-pressed={channel === c} onClick={() => choose(c)}>
                      {sites[c].short}
                      {coverFirst ? (
                        (draft.covers?.[c] || (c === 'bilibili' && draft.covers?.bilibiliWide)) && <i />
                      ) : plans.find((plan) => plan.post.channel === c)?.errors.length ? (
                        <CircleAlert className="warn" />
                      ) : draft.overrides[c] ? (
                        <i />
                      ) : null}
                    </button>
                  ))}
                </div>
                {(channel ? channel === 'bilibili' : artDraft.channels.includes('bilibili')) && (
                  <BiliFormats
                    film={film}
                    draft={artDraft}
                    ratio={biliRatio}
                    select={(r) => {
                      manualRatio.current = true
                      setBiliRatio(r)
                    }}
                    update={update}
                    busy={busy}
                    working={working}
                  />
                )}
                <CoverGenerator
                  biliRatio={biliRatio}
                  suggestRatio={(r) => {
                    if (!manualRatio.current) setBiliRatio(r)
                  }}
                  initialOpen={coverFirst}
                  suggestFormats={
                    coverFirst && !channel
                      ? (next) => {
                          if (!manualFormats.current)
                            selectFormats(next.length ? next : originalFormats.current)
                        }
                      : undefined
                  }
                  jump={(at) => {
                    if (video.current) {
                      video.current.pause()
                      video.current.currentTime = at
                      video.current.scrollIntoView({ block: 'nearest' })
                    }
                  }}
                  film={film}
                  draft={artDraft}
                  channel={channel}
                  designs={report.designs || []}
                  update={update}
                  refresh={load}
                  busy={busy}
                  working={working}
                  saveRef={(file) => saveCover(film, video, file)}
                />
                <FilmCovers
                  film={film}
                  biliRatio={biliRatio}
                  draft={artDraft}
                  channel={channel}
                  choose={choose}
                  update={update}
                  busy={busy}
                  working={working}
                />
                {!coverFirst && (
                  <fieldset disabled={busy}>
                    <CopyFields channel={channel} d={draft} update={update} />
                    {!channel && draft.channels.includes('bilibili') && (
                      <BiliOptions d={draft} update={update} />
                    )}
                    <div className="pub-flags">
                      <label>
                        <input
                          type="checkbox"
                          checked={draft.ai}
                          onChange={(e) => update({ ai: e.target.checked })}
                        />
                        在正文注明「本视频含 AI 生成内容。」
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={draft.mode === 'prepare'}
                          onChange={(e) => update({ mode: e.target.checked ? 'prepare' : 'submit' })}
                        />
                        仅上传和填写，在各平台手动提交
                      </label>
                    </div>
                  </fieldset>
                )}
                {!coverFirst &&
                  plans.map(
                    (v) =>
                      v.errors.length > 0 && (
                        <button
                          key={v.post.channel}
                          className="pub-fix"
                          onClick={() => choose(v.post.channel)}
                        >
                          <CircleAlert />
                          {sites[v.post.channel].short} · {v.errors.join('，')}
                          <ArrowRight />
                        </button>
                      ),
                  )}
              </>
            )}
            {view === 'review' && preview && (
              <>
                <h3>最后核对 · {selected} 个平台</h3>
                {preview.plans.map(({ post, hints }) => (
                  <section key={post.channel} className="pub-review">
                    <div className="pub-line">
                      <Brand c={post.channel} />
                      <b>{sites[post.channel].name}</b>
                      <small>
                        {preview.accounts[post.channel].label ||
                          (preview.accounts[post.channel].state === 'login'
                            ? '请先登录'
                            : '请核对专用窗口账号')}
                      </small>
                    </div>
                    <div className="art-final">
                      <ReviewCover project={film.project} post={post} />
                      <FinalText post={post} />
                    </div>
                    {hints.map((t) => (
                      <small key={t}>{t}</small>
                    ))}
                  </section>
                ))}
              </>
            )}
            {view === 'history' && <Records report={report} run={action} />}
          </div>
        </div>
        <footer>
          {coverFirst ? (
            <>
              <small>{dirty ? '已修改封面，关闭时保存到本机' : '生成记录保存在本机，采用后才更新草稿'}</small>
              <button disabled={busy} className="primary" onClick={leave}>
                <Check />
                {dirty ? '保存并返回作品库' : '返回作品库'}
              </button>
            </>
          ) : editing ? (
            <>
              <button disabled={busy || !dirty} onClick={() => save(false)}>
                <Save />
                保存草稿
              </button>
              <small>
                {dirty ? '未保存 · 关闭时保存到本机' : '草稿仅保存在本机'}　
                {!report.browser ? '请安装 Chrome 或 Edge' : problem ? '请先处理文案提醒' : ''}
              </small>
              <button disabled={!ready} className="primary" onClick={() => save(true)}>
                <ListChecks />
                核对发布 · {selected}
                <ArrowRight />
              </button>
            </>
          ) : view === 'review' ? (
            <>
              <button
                disabled={busy}
                onClick={() => {
                  setView('edit')
                  show(undefined)
                }}
              >
                <ArrowLeft />
                返回编辑
              </button>
              <small>请确认账号、公开内容与发布权利</small>
              <button disabled={!ready} className="primary" onClick={confirm}>
                <Send />
                {primary}
              </button>
            </>
          ) : (
            <>
              <small aria-live="polite">
                {report.history.filter((v) => ongoing(v.step)).length} 处理中　·　
                {report.history.filter((v) => held(v.step)).length} 待接手或核实
              </small>
              <button className="primary" onClick={leave}>
                返回作品库
              </button>
            </>
          )}
        </footer>
      </div>
    </Overlay>
  )
}
