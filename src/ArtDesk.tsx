import { useEffect, useState } from 'react'
import {
  Aperture,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  Check,
  ChevronRight,
  Eye,
  Frame,
  ImagePlus,
  Plus,
  ScanEye,
  Shapes,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { Modal, UploadButton, useStudio, media } from './ui'
import { modes } from '../studio/workflow-model'
import {
  presetsArt,
  profileFields,
  stagingFields,
  artWarnings,
  type ArtProfile,
  type Staging,
  type SavedStyle,
} from '../studio/art-model'
import { ArtChecks } from './ArtChecks'
export type ArtInfo = ReturnType<typeof import('../studio/art').artOverview>
const pages = ['全片风格', '分镜调度', '画面质检', '个人风格库']
const icons = [Aperture, Frame, ScanEye, Bookmark]
export function Stripe({ style }: { style: ArtProfile }) {
  return (
    <span className="art-stripe">
      {style.palette.map((color, i) => (
        <i key={i} style={{ background: color }} />
      ))}
    </span>
  )
}
function StyleSources({
  draft,
  busy,
  setBusy,
}: {
  draft: (style: ArtProfile) => void
  busy: boolean
  setBusy: (b: boolean) => void
}) {
  const { p, act, ask } = useStudio()
  const [refs, set] = useState<string[]>([])
  const [max, more] = useState(16)
  const images = p.assets.filter((a) => !a.archived && a.kind === 'image')
  const selected = refs.filter((id) => images.some((a) => a.id === id))
  const analyze = async () => {
    if (
      !(await ask(
        '分析 ' + selected.length + ' 张图片？',
        '只将选中的图片预览交给已登录的 Codex 分析色彩与摄影语言。结果会替换面板草稿，保存前不会更改项目。',
        '分析参考图',
      ))
    )
      return
    setBusy(true)
    const result = await act(
      'art_analyze',
      { project: p.id, assets: selected },
      '风格草稿已生成，请核对并应用',
    )
    if (result) draft(result.draft)
    setBusy(false)
  }
  return (
    <details className="art-sources">
      <summary>
        <ImagePlus />
        从参考图提炼风格 <small>可选 1 至 4 张</small>
        <ChevronRight />
      </summary>
      <p>只提取配色、空间和受光，不自动用作角色或视频参考。第一张优先。</p>
      <div className="art-samples">
        {images.slice(0, max).map((a) => (
          <button
            key={a.id}
            disabled={busy || (!selected.includes(a.id) && selected.length >= 4)}
            title={a.name}
            aria-label={'参考图 ' + a.name}
            aria-pressed={selected.includes(a.id)}
            onClick={() =>
              set(selected.includes(a.id) ? selected.filter((id) => id !== a.id) : [...selected, a.id])
            }
          >
            <img loading="lazy" src={media(p, a.id, true)} alt={a.name} />
            {selected.includes(a.id) && <b>{selected.indexOf(a.id) + 1}</b>}
          </button>
        ))}
      </div>
      <div className="row wrap">
        <UploadButton
          imagesOnly
          label="导入参考图"
          onDone={(a) => {
            if (a.kind === 'image') set((v) => [...new Set([...v, a.id])].slice(0, 4))
          }}
        />
        {images.length > max && <button onClick={() => more(max + 24)}>更多图片</button>}
        <div className="grow" />
        <button disabled={busy || !selected.length} onClick={analyze}>
          <Sparkles />
          {busy ? '正在分析…' : '分析参考图'}
        </button>
      </div>
    </details>
  )
}
function ProfileForm({ style, change }: { style: ArtProfile; change: (v: Partial<ArtProfile>) => void }) {
  const hues = style.palette
  const update = (index: number, v: string) => change({ palette: hues.map((c, i) => (index === i ? v : c)) })
  return (
    <div className="art-form">
      <div className="art-row">
        <label>
          风格名称
          <input maxLength={56} value={style.name} onChange={(e) => change({ name: e.target.value })} />
        </label>
        <div className="art-palette">
          <small>主色板</small>
          <div className="row">
            {hues.map((c, i) => (
              <div key={i} className="art-color">
                <input
                  type="color"
                  aria-label={'选择颜色 ' + (i + 1)}
                  value={/^#[\da-f]{6}$/i.test(c) ? c : '#000000'}
                  onChange={(e) => update(i, e.target.value.toUpperCase())}
                />
                <input
                  type="text"
                  aria-label={'色号 ' + (i + 1)}
                  maxLength={7}
                  value={c}
                  onChange={(e) => update(i, e.target.value.toUpperCase())}
                />
                {hues.length > 3 && (
                  <button
                    title="移除此颜色"
                    aria-label={'移除色号 ' + (i + 1)}
                    onClick={() => change({ palette: hues.filter((_, j) => i !== j) })}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {hues.length < 6 && (
              <button
                aria-label="添加颜色"
                title="添加颜色"
                onClick={() => change({ palette: [...hues, '#E3DFD1'] })}
              >
                <Plus />
              </button>
            )}
          </div>
        </div>
      </div>
      {Object.entries(profileFields).map(([key, label]) => (
        <label key={key} className={key === 'video' ? 'art-span' : ''}>
          {label}
          {key === 'video' ? (
            <input
              placeholder="可选，自动编排时加入英文提示，不修改手写原文"
              value={style.video}
              maxLength={220}
              onChange={(e) => change({ video: e.target.value })}
            />
          ) : (
            <textarea
              rows={2}
              maxLength={320}
              value={style[key as keyof typeof profileFields]}
              onChange={(e) => change({ [key]: e.target.value })}
            />
          )}
        </label>
      ))}
    </div>
  )
}
function StagingForm({ shot, setShot }: { shot: string; setShot: (id: string) => void }) {
  const { p, act, ask } = useStudio()
  const s = p.shots.find((x) => x.id === shot) || p.shots[0]
  const [v, edit] = useState<Staging>(s?.art || {})
  const [original, reset] = useState(JSON.stringify(s?.art || {}))
  const dirty = original !== JSON.stringify(v)
  const stale = original !== JSON.stringify(s?.art || {})
  const warnings = s ? artWarnings(p, { ...s, art: v }) : []
  const useShot = (id: string) => {
    const next = p.shots.find((x) => x.id === id)
    setShot(id)
    edit(next?.art || {})
    reset(JSON.stringify(next?.art || {}))
  }
  if (!s) return <p>请先在分镜表添加镜头。</p>
  return (
    <section className="art-staging">
      <div className="row">
        <select
          aria-label="当前分镜"
          className="grow"
          value={s.id}
          onChange={async (e) => {
            const id = e.target.value
            if (!dirty || (await ask('切换分镜？', '当前镜头的调度草稿尚未保存。', '放弃草稿'))) useShot(id)
          }}
        >
          {p.shots.map((s, i) => (
            <option key={s.id} value={s.id}>
              {i + 1} · {s.title}
            </option>
          ))}
        </select>
        <span>{s.seconds} 秒</span>
      </div>
      <div className="art-staging-scene">{s.description || s.english || s.title}</div>
      <div className="art-form">
        {Object.entries(stagingFields).map(([k, label], i) => (
          <label key={k} className={i === 0 ? 'art-span' : ''}>
            {label}
            <textarea
              maxLength={k === 'video' ? 200 : 380}
              rows={2}
              value={v[k as keyof Staging] || ''}
              placeholder={
                [
                  '视线先落在哪里，随后发生什么变化',
                  '画面左右、前后层次、人物的视线对象',
                  '人物本人的哪只手、接触点和受力先后',
                  '主光来源、阴影方向、环境反射',
                  '距离、角度、焦点和构图留白',
                  '可选，自动编排时补充站位或动作。例如 She keeps the torch in her left hand.',
                ][i]
              }
              onChange={(e) => edit({ ...v, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="art-notes">
        <b>发送前检查</b>
        {warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        {!warnings.length && <p>暂无文字冲突提示。生成后仍需查看实际画面。</p>}
        <small>本镜调度用于图片要求及质检。只有英文调度会追加到 H3 自动编排中，发送前请核对最终原文。</small>
      </div>
      {stale && <p className="warn">调度已更新，重新载入后再修改。</p>}
      <footer className="row">
        <button onClick={() => useShot(s.id)}>
          <Undo2 />
          重新载入
        </button>
        <div className="grow" />
        <button
          className="primary"
          disabled={
            !dirty ||
            stale ||
            !!(v.video && (!/^[a-zA-Z0-9 ,.'()/-]*$/.test(v.video) || v.video.includes('--')))
          }
          onClick={async () => {
            const result = await act(
              'configure_art',
              { project: p.id, shot: s.id, staging: v },
              '已保存镜头调度',
            )
            if (result) {
              reset(JSON.stringify(result.staging || {}))
              edit(result.staging || {})
            }
          }}
        >
          <Check />
          保存本镜调度
        </button>
      </footer>
    </section>
  )
}

export function ArtDesk() {
  const { p, s, state, show, act, read, ask, notify } = useStudio()
  const [tab, go] = useState(() => {
    const query = new URLSearchParams(location.search)
    return query.get('page') === 'art'
      ? Math.max(0, ['style', 'shot', 'checks', 'library'].indexOf(query.get('artTab') || ''))
      : 0
  })
  const [info, loaded] = useState<ArtInfo>()
  const [style, setStyle] = useState<ArtProfile>(p.art?.style ?? presetsArt.film)
  const [source, bind] = useState<SavedStyle>()
  const [selection, setSelection] = useState(s?.id || '')
  const [busy, lock] = useState(false)
  const [origin, remember] = useState<string | undefined>(JSON.stringify(p.art?.style))
  const [query, filter] = useState('')
  useEffect(() => {
    let current = true
    void read('get_art_direction', { project: p.id }).then((r) => {
      if (current && r) loaded(r)
    })
    return () => {
      current = false
    }
  }, [p.id, p.rev, state.shelf.rev, state.config.shareGlobalByDefault])
  const fresh = !!info && info.revision === p.rev
  const changed = JSON.stringify(style) !== JSON.stringify(p.art?.style)
  const stale = origin !== JSON.stringify(p.art?.style)
  const collection =
    info?.library.filter((x) => x.style.name.toLowerCase().includes(query.trim().toLowerCase())) || []
  const choose = (value: ArtProfile, saved?: SavedStyle) => {
    setStyle(value)
    bind(saved)
    remember(JSON.stringify(p.art?.style))
    go(0)
  }
  const validate = () => {
    const error = !style.name.trim()
      ? '请填写风格名称'
      : style.palette.some((c) => !/^#[a-f\d]{6}$/i.test(c))
        ? '色号格式为 #RRGGBB'
        : [style.color, style.lighting, style.composition, style.camera, style.material].some(
              (x) => !x.trim(),
            )
          ? '请补全色调、光线、构图、视角和材质'
          : !/^[a-zA-Z0-9 ,.'()/-]*$/.test(style.video) || style.video.includes('--')
            ? 'H3 提示请用简短英文与常规标点，或留空'
            : ''
    if (error) notify(error)
    return !error
  }
  const save = async (replace?: string) => {
    if (
      !validate() ||
      !(await ask(
        replace ? '更新个人风格？' : '存入个人风格库？',
        '将保存名称、色板和画面描述。请确认描述中没有人物姓名或项目私有信息。不会同步原图或修改其他项目。',
        replace ? '确认更新' : '确认收藏',
      ))
    )
      return
    lock(true)
    const done = await act(
      'art_library',
      { project: p.id, style, replace, libraryRevision: info?.libraryRevision },
      '个人风格已保存',
    )
    if (done) {
      bind(undefined)
      go(3)
      filter('')
    }
    lock(false)
  }
  const apply = async () => {
    if (!validate()) return
    if (
      p.art &&
      !(await ask(
        '应用新美术方向？',
        '已完成的图片与视频会保留。受影响的参考图需重新检查，相关排队任务可能需要重新提交。',
        '确认应用',
      ))
    )
      return
    lock(true)
    const r = await act('configure_art', { project: p.id, style }, '已应用到当前项目')
    if (r) {
      setStyle(r.style)
      remember(JSON.stringify(r.style))
    }
    lock(false)
  }
  const disable = async () => {
    if (
      !(await ask(
        '停用本项目美术指导？',
        '清除本项目的美术方向、图像检查记录和返工设置。保留图片、分镜调度和个人风格库。',
        '停用',
      ))
    )
      return
    if (await act('art_disable', { project: p.id }, '已停用美术指导')) remember(undefined)
  }
  const need = Object.keys(state.workflow?.artWait || {}).length
  return (
    <Modal title="电影美术指导" wide>
      <div className="art-desk">
        <header className="art-header">
          <div className="grow">
            <strong className="ell">{p.title}</strong>
            <small>
              {modes[state.workflow!.mode]}　·　{p.art?.style.name || '尚未应用美术方向'}
            </small>
          </div>
          <button className="link" onClick={() => show('使用指南')}>
            <BookOpen />
            使用指南
          </button>
          <button onClick={() => show('制作流程')}>
            制作流程
            <ArrowUpRight />
          </button>
        </header>
        <nav className="art-tabs">
          {pages.map((label, i) => {
            const Icon = icons[i]
            return (
              <button key={label} aria-pressed={i === tab} onClick={() => go(i)} disabled={busy}>
                <Icon />
                {label}
                {i === 2 && need > 0 && <b>{need}</b>}
              </button>
            )
          })}
        </nav>
        {tab === 0 && (
          <section className="art-plan">
            <div className="art-presets">
              {Object.values(presetsArt).map((v) => (
                <button
                  aria-pressed={JSON.stringify(style) === JSON.stringify(v)}
                  key={v.name}
                  onClick={() => choose(v)}
                  disabled={busy}
                >
                  <Stripe style={v} />
                  <span>{v.name}</span>
                </button>
              ))}
            </div>
            <StyleSources draft={choose} busy={busy} setBusy={lock} />
            <ProfileForm style={style} change={(v) => setStyle({ ...style, ...v })} />
            {stale && <p className="warn">美术设定已被另一个窗口修改，请重新载入后再应用。</p>}
            <footer className="row wrap">
              {p.art && (
                <button className="link" disabled={busy} onClick={disable}>
                  停用
                </button>
              )}
              <button
                className="link"
                disabled={busy}
                onClick={() => choose(p.art?.style ?? presetsArt.film)}
              >
                <Undo2 />
                重新载入
              </button>
              <div className="grow" />
              {info?.shared && (
                <button disabled={busy || !fresh} onClick={() => save()}>
                  <Bookmark />
                  存入个人库
                </button>
              )}
              {source && info?.shared && (
                <button
                  disabled={busy || !fresh || info.library.find((x) => x.id === source.id)?.at !== source.at}
                  onClick={() => save(source.id)}
                >
                  更新收藏
                </button>
              )}
              <button className="primary" onClick={apply} disabled={!changed || busy || stale}>
                <Check />
                {changed ? '应用到项目' : '已应用'}
              </button>
            </footer>
          </section>
        )}
        {(tab === 1 || tab === 2) && !p.art && (
          <div className="art-empty">
            <Shapes />
            <b>先选择全片美术方向</b>
            <span>可直接应用预设，也可以从参考图提炼风格。</span>
            <button onClick={() => go(0)}>选择方向</button>
          </div>
        )}
        {p.art && (
          <div hidden={tab !== 1}>
            <StagingForm shot={selection} setShot={setSelection} />
          </div>
        )}
        {tab === 2 && p.art && info && <ArtChecks info={info} shot={selection} />}
        {tab === 3 &&
          info &&
          (!info.shared ? (
            <div className="art-empty">
              <Bookmark />
              <b>本项目未启用全局库</b>
              <p>允许访问全局库后，可在不同项目间复用个人风格。当前项目仍能直接应用预设。</p>
              <button onClick={() => show('AI 接入')}>查看项目权限</button>
            </div>
          ) : (
            <>
              <div className="row">
                <input
                  className="grow"
                  placeholder="搜索个人风格"
                  aria-label="搜索个人风格"
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                />
                <small>{info.library.length} / 100</small>
              </div>
              <small>每次应用都会复制一份到项目。修改收藏不会影响已使用它的项目。</small>
              {!collection.length && (
                <div className="art-empty">
                  <Bookmark />
                  <b>{query ? '没有匹配的风格' : '还没有个人风格'}</b>
                  <button onClick={() => go(0)}>编辑全片风格</button>
                </div>
              )}
              <div className="art-library">
                {collection.map((item) => (
                  <article key={item.id}>
                    <Stripe style={item.style} />
                    <b>{item.style.name}</b>
                    <p>{item.style.color}</p>
                    <div className="row">
                      <button className="link" onClick={() => choose(item.style, item)}>
                        <Eye />
                        查看与应用
                      </button>
                      <div className="grow" />
                      <button
                        className="icon"
                        aria-label={'移除 ' + item.style.name}
                        onClick={async () => {
                          if (
                            await ask(
                              '移除「' + item.style.name + '」？',
                              '只移除个人库收藏，已经应用的项目继续使用自己的副本。',
                              '移除',
                            )
                          )
                            await act(
                              'art_library',
                              { project: p.id, remove: item.id, libraryRevision: info.libraryRevision },
                              '已移除收藏',
                            )
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ))}
      </div>
    </Modal>
  )
}
