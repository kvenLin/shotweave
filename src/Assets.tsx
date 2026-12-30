import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  ChevronRight,
  FolderOpen,
  Images,
  ZoomIn,
  Play,
  Pause,
  Globe2,
  Folder,
  Users,
  Archive,
  RotateCcw,
  Sparkles,
  Plus,
  Check,
  UserRound,
  Mic2,
  Trash2,
  X,
  ArrowRight,
} from 'lucide-react'
import { asset, type Project, type Asset, type Character } from '../studio/types'
import { assetFilter, linked, bindingOf } from '../studio/prep'
import { useStudio, media, Empty, UploadButton, Badge, ReviewBar, pad, status, Field } from './ui'
import { Overlay } from './Overlay'
import { FrameReview } from './FrameReview'
import { Find } from './Board'
import { names, RequestPicture, ImageLink } from './ImageDesk'
import type { Casting } from '../studio/casting'
export type Choice = { title: string; kind?: 'image' | 'audio' | 'extra'; onPick: (a: Asset) => void }
type LibraryProps = { choice?: Choice; close?: () => void; owner?: Project; characters?: boolean }
export function Library({ choice, close, owner, characters = false }: LibraryProps) {
  const { state, p, show, act } = useStudio()
  const [global, switchTo] = useState((owner || p || state.shelf).id === 'global'),
    [people, tab] = useState(characters)
  const current = global || !p ? state.shelf : p
  const exit = () => (close ? close() : show(''))
  const [picked, afterCopy] = useState('')
  useEffect(() => {
    if (!picked || !choice || !p) return
    const a = asset(p, picked)
    if (a) {
      choice.onPick(a)
      exit()
    }
  }, [picked, p])
  const copying = !!choice && global && owner?.id !== 'global' && !!p
  const pick = async (a: Asset) => {
    if (!choice) return
    if (copying) {
      const r = await act('import_global', { project: p.id, asset: a.id }, '已复制到当前项目')
      if (r) afterCopy(r.asset.id)
    } else {
      choice.onPick(a)
      exit()
    }
  }
  return (
    <Overlay title={choice?.title || '素材管理'} onClose={exit} wide>
      <div className="row shelf-head">
        <div className="filters">
          {p && owner?.id !== 'global' && (
            <button className={!global ? 'active' : ''} onClick={() => switchTo(false)}>
              <Folder />
              项目素材
            </button>
          )}
          <button className={global ? 'active' : ''} onClick={() => switchTo(true)}>
            <Globe2 />
            全局素材
          </button>
        </div>
        {!choice && (
          <div className="row">
            <button className={!people ? 'tag active' : 'tag'} onClick={() => tab(false)}>
              <Images />
              素材库 · {current.assets.filter((a) => !a.archived).length}
            </button>
            <button className={people ? 'tag active' : 'tag'} onClick={() => tab(true)}>
              <Users />
              角色档案 · {current.cast?.length || 0}
            </button>
          </div>
        )}
      </div>
      <small className="shelf-about">
        {global
          ? '跨项目复用。加入项目时会复制一份，后续修改互不影响。'
          : '当前项目　' + p.title + '　·　仅此项目可见'}
      </small>
      {people ? (
        <Characters key={current.id} owner={current} />
      ) : (
        <Catalog key={current.id} owner={current} choice={choice} onPick={pick} copying={copying} />
      )}
    </Overlay>
  )
}
function Catalog({
  choice,
  owner: p,
  onPick,
  copying,
}: {
  choice?: Choice
  owner: Project
  onPick: (a: Asset) => void
  copying: boolean
}) {
  const { s, act } = useStudio()
  const global = p.id === 'global'
  const [drawing, draw] = useState<string>()
  const [q, set] = useState(''),
    [type, kind] = useState(''),
    [review, filter] = useState(''),
    [scope, range] = useState(''),
    [preview, inspect] = useState(''),
    [limit, more] = useState(36)
  const byShot = useMemo(() => new Map(p.shots.map((v) => [v.id, new Set(linked(p, v))])), [p])
  const selected = asset(p, preview)
  const reviewPlayer = useRef<HTMLVideoElement>(null)
  const fixed = choice?.kind && choice.kind !== 'extra' ? choice.kind : ''
  const list = assetFilter(p, p.assets, {
    query: q,
    kind: fixed || type,
    review,
    archived: scope === 'archived',
    shot: scope === 'current' ? s?.id : '',
  }).filter((a) => {
    if (choice?.kind === 'extra' && a.kind === 'audio') return false
    if (scope === 'cast') return !!p.cast?.some((c) => c.audio === a.id || c.portrait === a.id)
    if (scope === 'unused')
      return (
        !p.cast?.some((c) => c.audio === a.id || c.portrait === a.id) &&
        p.music !== a.id &&
        !p.mv?.tracks.some((t) => t.asset === a.id) &&
        p.mv?.previous.music !== a.id &&
        ![...byShot.values()].some((ids) => ids.has(a.id))
      )
    if (scope === 'generated') return !!a.recipe
    if (scope === 'imported') return !a.recipe
    return true
  })
  function pick(a: Asset) {
    if (choice) {
      onPick(a)
    } else inspect(a.id)
  }
  return (
    <>
      {' '}
      <div className="row">
        <Find q={q} set={set} label="搜索文件名、角色或审核意见" />
        {!global && (
          <button
            className="icon"
            aria-label="打开收件箱"
            data-hint="打开收件箱"
            onClick={() => act('open_folder', { project: p.id, place: 'inbox' })}
          >
            <FolderOpen />
          </button>
        )}
        {!global && !choice && (
          <>
            <ImageLink />
            <button onClick={() => draw('')}>
              <Sparkles />
              AI 生图
            </button>
          </>
        )}
        <UploadButton
          owner={p}
          audio={fixed === 'audio'}
          label="导入素材"
          onDone={() => {
            set('')
            kind('')
            filter('')
            range('')
          }}
        />
      </div>
      <div className="row library-tools">
        {!fixed && (
          <div className="row">
            {['', 'image', 'video', 'audio'].map((k, i) =>
              k === 'audio' && choice?.kind === 'extra' ? null : (
                <button key={k} className={type === k ? 'tag active' : 'tag'} onClick={() => kind(k)}>
                  {['全部', '图片', '视频', '音频'][i]}
                </button>
              ),
            )}
          </div>
        )}
        <select aria-label="素材范围" value={scope} onChange={(e) => range(e.target.value)}>
          <option value="">全部来源</option>
          {!global && <option value="current">本镜相关</option>}
          <option value="cast">角色资料</option>
          {!choice && <option value="archived">已归档</option>}
          <option value="unused">未使用</option>
          <option value="generated">AI 生成</option>
          <option value="imported">本地导入</option>
        </select>
        <select aria-label="审核状态" value={review} onChange={(e) => filter(e.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(status).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <small>{list.length} 份</small>
      </div>
      <div className="library-grid">
        {list.slice(0, limit).map((a) => (
          <div className="resource" key={a.id}>
            <button className="res-preview" aria-label={'预览 ' + a.name} onClick={() => inspect(a.id)}>
              {a.thumbnail ? <img loading="lazy" src={media(p, a.id, true)} /> : <AudioLines />}
              <span>
                {a.kind === 'audio'
                  ? '音频'
                  : a.target
                    ? names[a.target]
                    : a.kind === 'image'
                      ? '图片'
                      : '视频'}{' '}
                {a.duration > 0 ? a.duration.toFixed(1) + 's' : ''}
              </span>
              <ZoomIn className="zoomicon" />
            </button>
            <strong className="ell" data-hint={a.name}>
              {a.name}
            </strong>
            {a.kind === 'audio' && <Audition owner={p} track={a} />}
            <div className="row">
              <Badge value={a.review} />
              <button disabled={!!choice && a.review === 'changes'} className="link" onClick={() => pick(a)}>
                {choice ? (copying ? '复制并选用' : '选用') : '查看'}
                <ChevronRight />
              </button>
            </div>
          </div>
        ))}
      </div>
      {list.length > limit && <button onClick={() => more(limit + 36)}>再显示 36 份</button>}
      {!list.length && (
        <Empty>
          <Images />
          没有匹配的素材，可更换筛选条件或直接导入。
        </Empty>
      )}
      {selected && (
        <Overlay title={selected.name} onClose={() => inspect('')} wide>
          <div className="assetView">
            {selected.kind === 'image' ? (
              <img src={media(p, selected.id)} />
            ) : selected.kind === 'audio' ? (
              <audio controls src={media(p, selected.id)} />
            ) : (
              <video controls ref={reviewPlayer} src={media(p, selected.id)} />
            )}
          </div>
          <small>
            {selected.width ? selected.width + ' × ' + selected.height + '　' : ''}关联镜头　
            {p.shots
              .map((v, i) => (byShot.get(v.id)?.has(selected.id) ? pad(i + 1) : ''))
              .filter(Boolean)
              .join('、') || '暂无'}
          </small>
          <FrameReview key={selected.id} p={p} source={selected} player={reviewPlayer} />
          {selected.recipe && (
            <details>
              <summary>生成原文</summary>
              <pre>{selected.recipe}</pre>
            </details>
          )}
          <AssetTools
            owner={p}
            a={selected}
            key={selected.id}
            close={() => inspect('')}
            drawing={() => draw(selected.id)}
            allowTransfer={!choice}
          />
          <ReviewBar owner={p} media={selected} key={selected.id} />
          {choice && (
            <button
              disabled={selected.review === 'changes'}
              className="primary"
              onClick={() => pick(selected)}
            >
              {copying ? '复制并选用' : '选用此素材'}
            </button>
          )}
        </Overlay>
      )}
      {drawing !== undefined && (
        <RequestPicture target="reference" source={drawing || undefined} close={() => draw(undefined)} />
      )}{' '}
    </>
  )
}
export function Audition({ track, owner }: { track: Asset; owner?: Project }) {
  const { p: project, notify } = useStudio()
  const p = owner || project
  const audio = useRef<HTMLAudioElement>(null)
  const [time, update] = useState(0),
    [playing, set] = useState(false)
  function toggle() {
    const el = audio.current!
    if (playing) {
      el.pause()
      return
    }
    for (const other of document.querySelectorAll<HTMLAudioElement>('.audition audio'))
      if (other !== el) other.pause()
    el.play().catch(() => notify('音频无法播放，请核对文件'))
  }
  return (
    <div className="audition">
      <audio
        ref={audio}
        preload="none"
        src={media(p, track.id)}
        onTimeUpdate={(e) => update(e.currentTarget.currentTime)}
        onPlay={() => set(true)}
        onPause={() => set(false)}
        onEnded={() => update(0)}
      />
      <button className="icon" aria-label={(playing ? '暂停' : '试听') + track.name} onClick={toggle}>
        {playing ? <Pause /> : <Play />}
      </button>
      <input
        aria-label="试听进度"
        type="range"
        min="0"
        step=".01"
        max={track.duration}
        value={time}
        onChange={(e) => {
          audio.current!.currentTime = +e.target.value
          update(+e.target.value)
        }}
      />
      <small>{(time || track.duration).toFixed(1)}s</small>
    </div>
  )
}

function AssetTools({
  owner,
  a,
  close,
  drawing,
  allowTransfer,
}: {
  owner: Project
  a: Asset
  close: () => void
  drawing: () => void
  allowTransfer: boolean
}) {
  const { act, p } = useStudio()
  const [name, set] = useState(a.name)
  const global = owner.id === 'global'
  const update = (values: Partial<Asset>) =>
    act('manage_asset', { project: owner.id, revision: owner.rev, asset: a.id, ...values }, '素材已更新')
  return (
    <>
      <div className="row">
        <input
          className="grow"
          aria-label="素材名"
          maxLength={240}
          value={name}
          onChange={(e) => set(e.target.value)}
        />
        <button disabled={!name.trim() || name === a.name} onClick={() => update({ name })}>
          重命名
        </button>
      </div>
      {allowTransfer && (
        <div className="row">
          <button
            className="link"
            onClick={async () => {
              if (await update({ archived: !a.archived })) close()
            }}
          >
            {a.archived ? <RotateCcw /> : <Archive />}
            {a.archived ? '恢复' : '归档'}
          </button>
          {!a.archived && (
            <div className="row">
              {!global && a.kind === 'image' && (
                <button onClick={drawing}>
                  <Sparkles />请 AI 改图
                </button>
              )}
              {p && (
                <button
                  disabled={a.review === 'changes'}
                  onClick={async () => {
                    if (
                      await act(
                        global ? 'import_global' : 'publish_global',
                        { project: p.id, asset: a.id },
                        global ? '已加入项目素材' : '已存入全局素材',
                      )
                    )
                      close()
                  }}
                >
                  {global ? <Folder /> : <Globe2 />}
                  {global ? '加入当前项目' : '存入全局库'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}

const sourceText = {
  project: '项目已确认',
  global: '全局可复用',
  pending: '待确认',
  requested: '等待出图',
  failed: '生图失败',
  missing: '缺少',
  review: '需核对',
  unused: '无需准备',
}
function CastMatches({ owner }: { owner: Project }) {
  const { read, act, state, notify } = useStudio()
  const [report, setReport] = useState<Casting>()
  const [busy, lock] = useState(false)
  const access = owner.shareGlobal ?? state.config.shareGlobalByDefault
  useEffect(() => {
    let active = true
    setReport(undefined)
    read('get_cast', { project: owner.id }).then((r) => {
      if (active) setReport(r?.casting)
    })
    return () => {
      active = false
    }
  }, [owner.id, owner.rev, state.shelf.rev, access])
  if (!report || !report.roles.length || report.revision !== owner.rev || report.globalAvailable !== access)
    return null
  async function apply(missing: boolean) {
    if (!report || busy) return
    lock(true)
    try {
      if (missing) {
        const r = await act('request_image', {
          project: owner.id,
          target: 'missing_portraits',
          note: '按剧本中角色的外观和时代背景创作单人定妆照，保持项目整体风格。',
        })
        if (r) notify('已登记 ' + r.tasks.length + ' 张缺少的定妆照，交给接入的 AI 生图')
      } else {
        const r = await act('import_global', {
          project: owner.id,
          matchScript: true,
          libraryRevision: report.libraryRevision,
        })
        if (r)
          notify(
            '复用 ' +
              r.imported.length +
              ' 份资料，补齐 ' +
              r.bound.length +
              ' 个分镜' +
              (r.skipped.length ? '，部分项目需手动核对' : ''),
          )
      }
    } finally {
      lock(false)
    }
  }
  return (
    <section className="cast-matches">
      <div className="row wrap">
        <strong className="grow">剧本匹配 · {report.roles.length} 人</strong>
        <small>{access ? '已连接全局库' : '仅项目资料'}</small>
        {access &&
          report.roles.some((r) => [r.voice, r.portrait].some((v) => v === 'project' || v === 'global')) && (
            <button disabled={busy} onClick={() => apply(false)}>
              <Globe2 />
              复用并补齐分镜
            </button>
          )}
        {report.missingPortraits.length > 0 && (
          <button disabled={busy} onClick={() => apply(true)}>
            <Sparkles />
            登记缺图 · {report.missingPortraits.length}
          </button>
        )}
      </div>
      <div className="match-list">
        {report.roles.map((r) => (
          <div key={r.role}>
            <b>
              {r.role}
              {r.globalRole && r.globalRole !== r.role ? ' · ' + r.globalRole : ''}
            </b>
            <span data-source={r.portrait}>定妆 · {sourceText[r.portrait]}</span>
            <span data-source={r.voice}>音色 · {sourceText[r.voice]}</span>
          </div>
        ))}
      </div>
      <small>
        保留已有选择、首尾帧和已拍镜头。
        {!!report.failedPortraits?.length && '生图失败的角色请在「生图任务」查看原因，登记缺图不会自动重试。'}
        {report.needsReview.length > 0 && '待确认项请在项目或全局角色档案核对。'}
        {report.missingVoices.length > 0 && '缺音色时可让 AI 从单人对白镜头准备原声候选。'}
      </small>
    </section>
  )
}

function Characters({ owner }: { owner: Project }) {
  const { act, ask, p } = useStudio()
  const shared = owner.id === 'global'
  const [editing, edit] = useState<Character>(),
    [name, rename] = useState(''),
    [copying, copy] = useState<Character>(),
    [drawing, draw] = useState<Character>(),
    [q, search] = useState('')
  const roles = owner.cast || []
  const suggestions = new Map<string, Character>()
  for (const shot of owner.shots)
    for (const v of bindingOf(owner, shot).voices) {
      if (
        !/^角色 \d+$/.test(v.role) &&
        !roles.some((c) => v.role === c.role) &&
        !suggestions.get(v.role)?.audio
      )
        suggestions.set(v.role, { role: v.role, audio: v.audio })
    }
  const filtered = roles.filter((c) =>
    [c.role, ...(c.aliases || []), c.description].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const save = async (cast: Character[], apply = false) =>
    act('save_characters', { project: owner.id, revision: owner.rev, cast, apply }, '角色档案已保存')
  return (
    <>
      <div className="row">
        <Find q={q} set={search} label="搜索角色名或特征" />
        {!shared && <ImageLink />}
        <button className="primary" onClick={() => edit({ role: '', audio: '' })}>
          <Plus />
          新建角色
        </button>
      </div>
      {!shared && <CastMatches owner={owner} />}
      {suggestions.size > 0 && (
        <div className="row left wrap">
          <small>来自分镜</small>
          {[...suggestions.values()].map((c) => (
            <button className="tag" key={c.role} onClick={() => edit(c)}>
              <Plus />
              {c.role}
            </button>
          ))}
        </div>
      )}
      <div className="character-list">
        {filtered.map((c) => {
          const photo = asset(owner, c.portrait || ''),
            audio = asset(owner, c.audio)
          const candidate = owner.assets.find(
            (a) =>
              a.target === 'portrait' &&
              a.role === c.role &&
              !a.archived &&
              a.review !== 'changes' &&
              a.id !== photo?.id,
          )
          return (
            <section key={c.role} className="character-item">
              <button
                className="person-photo"
                onClick={() => edit(c)}
                aria-label={'查看' + c.role + '的定妆照'}
              >
                {photo || candidate ? (
                  <img src={media(owner, (photo || candidate)!.id, true)} />
                ) : (
                  <UserRound />
                )}
              </button>
              <div className="grow">
                <div className="row">
                  <h3>{c.role}</h3>
                  <div className="row">
                    <span className={c.portraitConfirmed ? 'verified' : 'unset'}>
                      {c.portraitConfirmed
                        ? '定妆已确认'
                        : photo
                          ? '定妆待确认'
                          : candidate
                            ? '有定妆候选'
                            : '缺定妆照'}
                    </span>
                    <span className={c.voiceConfirmed ? 'verified' : 'unset'}>
                      {c.voiceConfirmed ? '音色已确认' : audio ? '音色待确认' : '缺音色'}
                    </span>
                  </div>
                </div>
                {c.description && <p className="ell">{c.description}</p>}
                {audio ? (
                  <div className="voice-sample">
                    <small className="ell">{audio.name}</small>
                    <Audition track={audio} owner={owner} key={audio.id} />
                  </div>
                ) : (
                  <small>可添加一段只有该角色说话的干净录音。</small>
                )}
                <div className="row wrap">
                  <button className="link" onClick={() => edit(c)}>
                    编辑与确认
                    <ArrowRight />
                  </button>
                  <div className="row">
                    {!shared && (
                      <button className="link" onClick={() => draw(c)}>
                        <Sparkles />
                        AI 画定妆照
                      </button>
                    )}
                    {p && (
                      <button
                        onClick={() => {
                          copy(c)
                          rename(c.role)
                        }}
                      >
                        {shared ? <Folder /> : <Globe2 />}
                        {shared ? '加入项目' : '存入全局库'}
                      </button>
                    )}
                    <button
                      className="icon"
                      aria-label={'移除' + c.role}
                      onClick={async () => {
                        if (
                          await ask(
                            '移除「' + c.role + '」的档案？',
                            '原始素材和已经绑定的分镜会保留。',
                            '移除档案',
                            true,
                          )
                        )
                          await save(roles.filter((r) => r !== c))
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )
        })}
        {!filtered.length && (
          <Empty>
            <Users />
            {q ? '没有匹配的角色' : '添加人物，分别选定定妆照与音色。'}
          </Empty>
        )}
      </div>
      <small>AI 只能提议候选。你确认后，生图和视频准备都会读到角色参考。单镜指定的音色优先保留。</small>
      {editing && (
        <CharacterEditor owner={owner} initial={editing} close={() => edit(undefined)} save={save} />
      )}
      {copying && (
        <Overlay title={shared ? '将角色加入项目' : '将角色存入全局库'} onClose={() => copy(undefined)}>
          <p>将复制所选定妆照、音色、角色说明及确认状态，保留两个库各自的副本。</p>
          <Field name="目标库中的角色名">
            <input autoFocus value={name} maxLength={32} onChange={(e) => rename(e.target.value)} />
          </Field>
          <div className="end">
            <button onClick={() => copy(undefined)}>取消</button>
            <button
              disabled={!name.trim()}
              className="primary"
              onClick={async () => {
                if (
                  await act(
                    shared ? 'import_global' : 'publish_global',
                    { project: p.id, role: copying.role, asRole: name },
                    '角色已复制',
                  )
                )
                  copy(undefined)
              }}
            >
              复制角色
            </button>
          </div>
        </Overlay>
      )}
      {drawing && (
        <RequestPicture
          target="portrait"
          role={drawing.role}
          source={drawing.portrait || undefined}
          close={() => draw(undefined)}
        />
      )}
    </>
  )
}

function CharacterEditor({
  owner,
  initial,
  close,
  save,
}: {
  owner: Project
  initial: Character
  close: () => void
  save: (cast: Character[], apply: boolean) => Promise<any>
}) {
  const { notify } = useStudio()
  const [record, set] = useState(initial),
    [apply, batch] = useState(false)
  const [choice, pick] = useState<Choice>()
  const [baseline] = useState(() => JSON.stringify(owner.cast || []))
  const [aliases, alias] = useState((initial.aliases || []).join('、'))
  const [original] = useState(() => (owner.cast || []).find((c) => c.role === initial.role)?.role)
  const photo = asset(owner, record.portrait || ''),
    audio = asset(owner, record.audio)
  const shared = owner.id === 'global'
  const update = (v: Partial<Character>) => set((old) => ({ ...old, ...v }))
  const choose = (kind: 'audio' | 'image') =>
    pick({
      title: kind === 'image' ? '选择定妆照' : '选择音色',
      kind,
      onPick: (a) =>
        update(
          kind === 'image'
            ? { portrait: a.id, portraitConfirmed: false }
            : { audio: a.id, voiceConfirmed: false },
        ),
    })
  const submit = async () => {
    const roles = owner.cast || []
    if (JSON.stringify(roles) !== baseline) return notify('角色表已变化，请关闭后重新打开')
    const clean = [
      ...new Set(
        aliases
          .split(/[,，、]/)
          .map((v) => v.trim())
          .filter((v) => v && v !== record.role),
      ),
    ]
    const entry = shared ? { ...record, aliases: clean } : record
    if (await save(original ? roles.map((c) => (c.role === original ? entry : c)) : [...roles, entry], apply))
      close()
  }
  const candidates = owner.assets.filter(
    (a) =>
      a.target === 'portrait' &&
      a.role === original &&
      !a.archived &&
      a.review !== 'changes' &&
      a.id !== photo?.id,
  )
  return (
    <Overlay wide title={original ? '编辑角色 · ' + original : '新建角色'} onClose={close}>
      <div className="char-edit">
        <div>
          <button className="person-photo" onClick={() => choose('image')} aria-label="选择定妆照">
            {photo ? (
              <img src={media(owner, photo.id)} />
            ) : (
              <>
                <UserRound />
                选择定妆照
              </>
            )}
          </button>
          <div className="row">
            <button className="link" onClick={() => choose('image')}>
              <Images />
              {photo ? '更换照片' : '选择图片'}
            </button>
            {photo && (
              <button
                className="icon"
                aria-label="解除定妆照"
                onClick={() => update({ portrait: '', portraitConfirmed: false })}
              >
                <X />
              </button>
            )}
          </div>
          <label className="switch">
            <input
              type="checkbox"
              disabled={!photo || photo.review === 'changes'}
              checked={!!record.portraitConfirmed}
              onChange={(e) => update({ portraitConfirmed: e.target.checked })}
            />
            确认定妆照
          </label>
        </div>
        <div className="stack">
          <Field name="角色名 · 与分镜中说话人一致">
            <input
              maxLength={32}
              value={record.role}
              onChange={(e) => update({ role: e.target.value })}
              placeholder="角色名"
            />
          </Field>
          {shared && (
            <Field name="剧本别名" hint="用顿号分隔。别名重叠时会提示核对，不自动套用。">
              <input
                aria-label="剧本别名"
                placeholder="小名、称呼或英文名"
                value={aliases}
                onChange={(e) => alias(e.target.value)}
              />
            </Field>
          )}
          <Field name="外形和声音特征">
            <textarea
              rows={3}
              value={record.description || ''}
              maxLength={1200}
              onChange={(e) => update({ description: e.target.value })}
              placeholder="发型、服装、肤色、说话习惯等"
            />
          </Field>
          <div className="row">
            <button onClick={() => choose('audio')}>
              <Mic2 />
              {audio ? '更换音色' : '选择音色'}
            </button>
            {audio && (
              <>
                <small className="ell">{audio.name}</small>
                <button
                  aria-label="解除音色"
                  className="icon"
                  onClick={() => update({ audio: '', voiceConfirmed: false })}
                >
                  <X />
                </button>
              </>
            )}
          </div>
          {audio && <Audition track={audio} owner={owner} key={audio.id} />}
          <label className="switch">
            <input
              type="checkbox"
              disabled={!audio || audio.review === 'changes'}
              checked={!!record.voiceConfirmed}
              onChange={(e) => update({ voiceConfirmed: e.target.checked })}
            />
            确认音色
          </label>
        </div>
      </div>
      {candidates.length > 0 && (
        <>
          <small>AI 定妆候选 · 点击换入，保存时确认</small>
          <div className="ref-strip">
            {candidates.map((a) => (
              <button key={a.id} onClick={() => update({ portrait: a.id, portraitConfirmed: false })}>
                <img src={media(owner, a.id, true)} />
                {a.name}
              </button>
            ))}
          </div>
        </>
      )}
      {!shared && (
        <label className="switch">
          <input type="checkbox" checked={apply} onChange={(e) => batch(e.target.checked)} />
          用已确认音色补齐全片同名角色的空位，保留单镜选择
        </label>
      )}
      <div className="end">
        <button onClick={close}>取消</button>
        <button className="primary" disabled={!record.role.trim()} onClick={submit}>
          <Check />
          保存档案
        </button>
      </div>
      {choice && <Library owner={owner} choice={choice} close={() => pick(undefined)} />}
    </Overlay>
  )
}
