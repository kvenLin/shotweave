import { useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ImagePlus,
  LoaderCircle,
  ScanLine,
  Sparkles,
  Square,
  X,
  Film,
  ArrowUpRight,
} from 'lucide-react'
import type { LibraryItem } from '../studio/types'
import {
  chosenCover,
  coverPrompt,
  coverUrl,
  coverSizes,
  designing,
  requestedFormats,
  requestedBiliRatio,
  sites,
  coverSlot,
  ratioFor,
  type BiliRatio,
  type Channel,
  type CoverDesign,
  type Draft,
} from '../studio/publication'
import { api, useStudio } from './ui'
import './cover-generator.css'

type Props = {
  biliRatio: BiliRatio
  suggestRatio: (ratio: BiliRatio) => void
  initialOpen?: boolean
  suggestFormats?: (c: Channel[]) => void
  jump: (at: number) => void
  film: LibraryItem
  draft: Draft
  channel?: Channel
  designs: CoverDesign[]
  update: (p: Partial<Draft>) => void
  refresh: () => Promise<void>
  busy: boolean
  working: (action: () => Promise<void>) => Promise<void>
  saveRef: (file?: File) => Promise<string>
}
export function CoverGenerator({
  biliRatio,
  suggestRatio,
  initialOpen,
  suggestFormats,
  jump,
  film,
  draft,
  channel,
  designs,
  update,
  refresh,
  busy,
  working,
  saveRef,
}: Props) {
  const { ask, notify, state, act } = useStudio()
  const [watch, watchFilm] = useState(true)
  const [useCast, setUseCast] = useState(true)
  const sameEdit = !film.imported && film.revision === film.projectRevision - 1
  const composer = useRef<HTMLTextAreaElement>(null)
  const rights = state.projects.find((project) => project.id === film.project)?.rights
  const switchRequired = state.config.agent && state.config.activeOnly && state.project?.id !== film.project
  const permission = !state.config.agent
    ? '请先在「AI 接入」开启工作台的 AI 访问。'
    : !rights?.includes('read') || !rights.includes('generate')
      ? '请在「AI 接入」为该项目开启读取和生成权限。'
      : switchRequired
        ? 'AI 仅可访问当前项目。' + (watch ? '生成时将切换到「' : '请先切换到「') + film.projectTitle + '」。'
        : ''
  const [open, expand] = useState(() => !!initialOpen || designs.some(designing))
  const [prompt, write] = useState('')
  const [headline, title] = useState('')
  const [reference, usePicture] = useState<string>()
  const [older, history] = useState(false)
  const [reply, edit] = useState<{ id: string; text: string }>()
  const file = useRef<HTMLInputElement>(null)
  const targets = channel ? [channel] : draft.channels
  const relevant = designs.filter(
    (item) =>
      targets.includes(item.channel) &&
      (item.channel !== 'bilibili' || (item.biliRatio ?? '4:3') === biliRatio),
  )
  const active = designs.filter(designing)
  const rows = older ? relevant : targets.flatMap((c) => relevant.filter((v) => v.channel === c).slice(0, 1))
  const current = channel ? chosenCover(draft, channel, biliRatio) : draft.cover
  const brief = {
    prompt,
    headline: watch ? '' : headline,
    reference: watch ? undefined : reference,
    biliRatio,
  }
  const switchAndSend = watch && switchRequired && rights?.includes('read') && rights.includes('generate')
  const blocked =
    busy ||
    (!!permission && !switchAndSend) ||
    !targets.length ||
    !prompt.trim() ||
    active.some((t) => targets.includes(t.channel))
  const use = async (items: CoverDesign[]) => {
    const next = { ...draft.covers }
    const changes = items.filter(
      (i) => i.choice && i.choice.id !== chosenCover(draft, i.channel, i.biliRatio),
    )
    if (!changes.length) return
    const replacing = changes
      .filter((i) => chosenCover(draft, i.channel, i.biliRatio))
      .map((i) => sites[i.channel].short)
    if (
      replacing.length &&
      !(await ask(
        '采用新封面？',
        '将替换 ' + replacing.join('、') + ' 在当前本地草稿中的封面，保留原图和发布记录。',
        '采用封面',
      ))
    )
      return
    for (const item of changes) next[coverSlot(item.channel, item.biliRatio)] = item.choice
    update({ covers: next })
    notify('已应用到本地草稿，可继续调整裁切')
  }
  const send = (change?: { parent: CoverDesign; note: string }) =>
    working(async () => {
      if (
        change
          ? !change.note.trim() || !!permission || active.some((t) => t.channel === change.parent.channel)
          : blocked
      )
        return
      if (switchAndSend && !(await act('switch_project', { project: film.project, fromCover: true }))) return
      const result = await api('publish_draw_cover', {
        project: film.project,
        film: film.id,
        filmRevision: film.projectRevision,
        ...(change ? { prompt: change.note, headline: '', revise: change.parent.id } : brief),
        watchFilm: watch && !change,
        useCast: watch && !change && sameEdit && useCast,
        batch: crypto.randomUUID(),
        channels: change ? [change.parent.channel] : targets,
        confirm: true,
      })
      history(false)
      edit(undefined)
      await refresh()
      notify('已排队生成 ' + result.count + ' 张封面，可以关闭面板稍后查看')
    })
  const cancel = (item: CoverDesign) =>
    working(async () => {
      await api('publish_cancel_cover', { project: film.project, film: film.id, task: item.id })
      await refresh()
    })
  const chooseRef = (source?: File) => working(async () => usePicture(await saveRef(source)))
  const fresh = rows.filter((item) => item.choice && item.batch === relevant[0]?.batch)
  const reuse = (item: CoverDesign) => {
    watchFilm(!!item.watchFilm)
    setUseCast(item.useCast ?? true)
    write(item.prompt)
    title(item.headline)
    usePicture(item.reference)
    composer.current?.focus()
    notify(item.watchFilm ? '已带入需求，提交后会重新看原片' : '已带入原提示词和参考图，尚未生成')
  }
  return (
    <section className="cover-ai">
      <button
        className="cover-ai-open"
        aria-label="ImageGen 生成封面"
        aria-expanded={open}
        onClick={() => expand(!open)}
      >
        <Sparkles />
        <b>ImageGen 生成封面</b>
        <small>
          {active.length
            ? active.length + ' 张生成中'
            : designs.length
              ? designs.filter((t) => t.choice).length + ' 张候选'
              : '描述想法，Codex 看懂作品后设计'}
        </small>
        <ChevronDown />
      </button>
      {open && (
        <div className="cover-ai-body">
          <div className="cover-mode" role="group" aria-label="封面制作方式">
            <button disabled={busy} aria-pressed={watch} onClick={() => watchFilm(true)}>
              <Film />让 Codex 设计
            </button>
            <button disabled={busy} aria-pressed={!watch} onClick={() => watchFilm(false)}>
              <ImagePlus />
              手动指定
            </button>
          </div>
          <div className="cover-ai-targets">
            {targets.length ? (
              targets.map((c) => (
                <span key={c}>
                  {sites[c].short} · {ratioFor(c, biliRatio)}
                </span>
              ))
            ) : (
              <small>请先选择发布平台</small>
            )}
          </div>
          <textarea
            ref={composer}
            aria-label={watch ? '封面需求' : '封面提示词'}
            disabled={busy}
            value={prompt}
            maxLength={1600}
            rows={3}
            placeholder={
              watch
                ? '想要怎样的封面？比如，把整部片画成一张悬疑海报，用空船和红伞暗示离别，写上「她没有上船」。'
                : '描述想要的画面，例如雨夜码头，女主撑伞回望，脸上有暖色船灯的反光，电影剧照质感'
            }
            onChange={(e) => {
              const value = e.target.value
              write(value)
              if (watch && suggestFormats) suggestFormats(requestedFormats(value))
              if (!channel || channel === 'bilibili') suggestRatio(requestedBiliRatio(value))
            }}
          />
          {watch && sameEdit && (
            <label className="cover-cast">
              <input
                type="checkbox"
                checked={useCast}
                disabled={busy}
                onChange={(e) => setUseCast(e.target.checked)}
              />
              允许 Codex 参考本片对应镜头的角色名和已确认定妆照
            </label>
          )}
          {!watch && (
            <>
              <div className="cover-ai-line">
                <input
                  aria-label="封面大字"
                  disabled={busy}
                  maxLength={60}
                  value={headline}
                  onChange={(e) => title(e.target.value)}
                  placeholder="封面大字（可选，留空生成无字图）"
                />
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    const value = channel ? (draft.overrides[channel]?.title ?? draft.title) : draft.title
                    if (value.length > 60) return notify('标题超过 60 字，请单独填写精简的大字')
                    title(value)
                  }}
                >
                  用作品标题
                </button>
              </div>
              <div className="cover-ai-line cover-ai-inputs">
                <input
                  ref={file}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => {
                    const pic = e.target.files?.[0]
                    if (pic) void chooseRef(pic)
                    e.target.value = ''
                  }}
                />
                {reference ? (
                  <>
                    <img src={coverUrl(film.project, reference)} alt="将发送给 ImageGen 的参考图" />
                    <small>已选择参考图</small>
                    <button
                      className="icon"
                      disabled={busy}
                      aria-label="移除生图参考"
                      onClick={() => usePicture(undefined)}
                    >
                      <X />
                    </button>
                  </>
                ) : (
                  <small>参考图</small>
                )}
                <button disabled={busy} onClick={() => chooseRef()}>
                  <ScanLine />
                  参考当前帧
                </button>
                <button disabled={busy} onClick={() => file.current?.click()}>
                  <ImagePlus />
                  选图
                </button>
                {current && (
                  <button disabled={busy} onClick={() => usePicture(current)}>
                    用现有封面
                  </button>
                )}
              </div>
              <details>
                <summary>查看实际提示词</summary>
                {targets.map((c) => (
                  <div key={c} className="cover-ai-prompt">
                    <b>
                      {sites[c].short} · {coverSizes[ratioFor(c, biliRatio)].join(' × ')}
                    </b>
                    <p>{coverPrompt(brief, c)}</p>
                  </div>
                ))}
              </details>
            </>
          )}
          {permission && (
            <div className="cover-ai-line">
              <small className="warn" role="status">
                {permission}
              </small>
              {switchRequired && !watch && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    working(async () => {
                      await act(
                        'switch_project',
                        { project: film.project, fromCover: true },
                        '已切换到作品项目，尚未提交生图',
                      )
                    })
                  }
                >
                  切换到作品项目
                </button>
              )}
            </div>
          )}
          <div className="cover-ai-line cover-ai-send">
            {watch ? (
              <small>
                Codex 从成片抽帧，按主体配图，自由构图后对照参考复核。
                <br />
                不传整片和音频。每个平台生图一次，不自动重画。
              </small>
            ) : (
              <small>
                发送文字{reference ? '和 1 张参考图' : ''}到 Codex，每个平台消耗一次生图请求。
                <br />
                生成后先看候选图，不会自动发布。
              </small>
            )}
            <button className="primary" disabled={blocked} onClick={() => send()}>
              <Sparkles />
              {switchAndSend ? '切换并生成' : '生成'} {targets.length} 张封面
            </button>
          </div>
          {!!relevant.length && (
            <>
              <div className="cover-ai-line cover-ai-results">
                <b>封面候选</b>
                {!older && fresh.length > 1 && (
                  <button className="link" disabled={busy} onClick={() => use(fresh)}>
                    采用本批 {fresh.length} 张
                  </button>
                )}
                {(older || relevant.length > rows.length) && (
                  <button className="link" onClick={() => history(!older)}>
                    {older ? '只看最新' : '全部记录 · ' + relevant.length}
                  </button>
                )}
              </div>
              <div className="cover-ai-grid" aria-live="polite">
                {rows.map((item) => {
                  const applied =
                    item.choice && chosenCover(draft, item.channel, item.biliRatio) === item.choice.id
                  const originals = item.inputs?.filter((r) => r.at != null || !!r.portrait) ?? []
                  const frames =
                    item.inputs?.filter((r) => r.at != null).map(({ id, at }) => ({ id, at: at! })) ??
                    item.selection?.frames ??
                    []
                  const portraits = originals.filter((r) => r.portrait)
                  const canEdit = !busy && !permission && !active.some((t) => t.channel === item.channel)
                  return (
                    <article key={item.id}>
                      <b>
                        {sites[item.channel].short}
                        {item.channel === 'bilibili'
                          ? ' · ' + (item.choice?.framing?.ratio || item.biliRatio || '4:3')
                          : ''}
                      </b>
                      {item.choice ? (
                        <>
                          <a
                            href={coverUrl(film.project, item.choice.original || item.choice.id)}
                            target="_blank"
                            rel="noreferrer"
                            title="查看未裁切的原始构图"
                          >
                            <img
                              src={coverUrl(film.project, item.choice.id)}
                              alt={sites[item.channel].short + '封面候选'}
                            />
                          </a>
                          {item.review && (
                            <div className={'cover-check ' + item.review.status}>
                              <b>
                                {item.review.status === 'match'
                                  ? '复核未见明显偏差'
                                  : item.review.status === 'changes'
                                    ? '复核发现差异'
                                    : '需要人工核对'}
                              </b>
                              <p>{item.review.summary}</p>
                              {item.review.correction && reply?.id !== item.id && (
                                <button
                                  className="link"
                                  disabled={!canEdit}
                                  onClick={() => edit({ id: item.id, text: item.review!.correction })}
                                >
                                  带入修改建议
                                </button>
                              )}
                            </div>
                          )}
                          <button disabled={busy || !!applied} onClick={() => use([item])}>
                            {applied ? (
                              <>
                                <Check />
                                已采用
                              </>
                            ) : (
                              '采用封面'
                            )}
                          </button>
                          {reply?.id === item.id ? (
                            <div className="cover-note">
                              <textarea
                                autoFocus
                                disabled={busy}
                                maxLength={1600}
                                aria-label="封面修改要求"
                                rows={3}
                                placeholder="只说要改的地方，例如人脸放大一点，标题移到左上角"
                                value={reply.text}
                                onChange={(e) => edit({ id: item.id, text: e.target.value })}
                              />
                              <small>
                                将发送这张封面
                                {originals.length ? '、' + originals.length + ' 张原始参考' : ''}
                                和修改要求。生成一次，保留旧版。
                              </small>
                              <div className="cover-ai-line">
                                <button disabled={busy} onClick={() => edit(undefined)}>
                                  取消
                                </button>
                                <button
                                  className="primary"
                                  disabled={
                                    busy ||
                                    !!permission ||
                                    !reply.text.trim() ||
                                    active.some((t) => t.channel === item.channel)
                                  }
                                  onClick={() => send({ parent: item, note: reply.text })}
                                >
                                  生成修改版
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              className="link"
                              disabled={!canEdit}
                              title={permission || '基于这张封面继续修改'}
                              onClick={() => edit({ id: item.id, text: '' })}
                            >
                              继续改这张
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <small>
                            {designing(item) && <LoaderCircle className="pub-spin" />}
                            {item.message}
                          </small>
                          {designing(item) && (
                            <button disabled={busy} onClick={() => cancel(item)}>
                              <Square />
                              取消生成
                            </button>
                          )}
                        </>
                      )}
                      {(item.selection || originals.length > 0) && (
                        <div className="cover-source">
                          <div>
                            <small className="cover-method">
                              {item.revise
                                ? '沿用原始参考'
                                : item.selection?.mode === 'create'
                                  ? '全新构图'
                                  : item.selection?.mode === 'reference'
                                    ? '参考原片特征'
                                    : '沿用原片画面'}
                            </small>
                            <small>
                              {frames.length
                                ? '原帧 ' +
                                  frames.length +
                                  ' 张' +
                                  (portraits.length ? ' · 定妆 ' + portraits.length + ' 张' : '')
                                : '纯文字生图'}
                            </small>
                          </div>
                          <div>
                            {frames.map(({ id, at }) => (
                              <button
                                key={id}
                                title="跳到原片这一刻"
                                disabled={busy}
                                onClick={() => jump(at)}
                              >
                                <img loading="lazy" src={coverUrl(film.project, id)} alt="选中原帧" />
                                {Math.floor(at / 60)}:{(at % 60).toFixed(2).padStart(5, '0')}
                                <ArrowUpRight />
                              </button>
                            ))}
                            {portraits.map(({ id, portrait }) => (
                              <a
                                key={id}
                                href={coverUrl(film.project, id)}
                                target="_blank"
                                rel="noreferrer"
                                title="查看实际参考的定妆照"
                              >
                                <img
                                  loading="lazy"
                                  src={coverUrl(film.project, id)}
                                  alt={portrait + '定妆照'}
                                />
                                {portrait} · 定妆
                                <ArrowUpRight />
                              </a>
                            ))}
                          </div>
                          {item.selection?.concept && <b>{item.selection.concept}</b>}
                          {item.selection && <p>{item.selection.reason}</p>}
                        </div>
                      )}
                      <details>
                        <summary>生成记录</summary>
                        <small>{new Date(item.created).toLocaleString('zh-CN')}</small>
                        {item.watchFilm && <p>需求　{item.prompt}</p>}
                        {item.selection?.summary && <p>影片内容　{item.selection.summary}</p>}
                        {item.selection && <small>分析阶段看过 {item.selection.reviewed} 张成片画面</small>}
                        {item.inputs && (
                          <div className="cover-bindings">
                            <b>
                              {item.choice ? '提交给 Codex 生图的附图' : '生图附图'} · {item.inputs.length} 张
                            </b>
                            {item.inputs.map((r, i) => (
                              <a
                                key={r.id}
                                href={coverUrl(film.project, r.id)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <img
                                  loading="lazy"
                                  src={coverUrl(film.project, r.id)}
                                  alt={'参考图 ' + (i + 1)}
                                />
                                <span>
                                  图 {i + 1} · {r.role}
                                </span>
                              </a>
                            ))}
                          </div>
                        )}
                        {item.sent && <small>镜织提交的生图要求</small>}
                        {item.sent && <p>{item.sent}</p>}
                        {item.revisedPrompt && (
                          <>
                            <small>ImageGen 返回的提示词</small>
                            <p>{item.revisedPrompt}</p>
                          </>
                        )}
                        {!item.revise && (
                          <button disabled={busy} className="link" onClick={() => reuse(item)}>
                            {item.watchFilm ? '复用这条需求' : '复用提示词与参考'}
                          </button>
                        )}
                      </details>
                    </article>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
