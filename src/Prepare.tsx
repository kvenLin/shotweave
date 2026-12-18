import { useMemo, useState, useRef } from 'react'
import { Play, Pause } from 'lucide-react'
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronRight,
  FolderOpen,
  Images,
  ImagePlus,
  Mic2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
  ZoomIn,
  SlidersHorizontal,
  ArrowLeftRight,
} from 'lucide-react'
import { asset, type Asset, type Binding, type Shot, type Voice, type Target } from '../studio/types'
import { bindingOf, assetFilter, linked, speakers } from '../studio/prep'
import { stillPlan } from '../studio/assessment'
import { useStudio, media, Empty, UploadButton, Badge, Field, Modal, ReviewBar, pad, status } from './ui'
import { Overlay } from './Overlay'
import { Assessment, ShotRail, ShotHeader, BlankSlot, Find, NoteLink } from './Board'

type Choice = { title: string; kind?: 'image' | 'audio' | 'extra'; onPick: (a: Asset) => void }
const names = { first: '首帧', last: '尾帧', reference: '参考图' }
export function Library({ choice, close }: { choice?: Choice; close?: () => void }) {
  const { p, s, show, act } = useStudio()
  const [q, set] = useState(''),
    [type, kind] = useState(''),
    [review, filter] = useState(''),
    [scope, range] = useState(''),
    [preview, inspect] = useState(''),
    [limit, more] = useState(36)
  const byShot = useMemo(() => new Map(p.shots.map((v) => [v.id, new Set(linked(p, v))])), [p])
  const selected = asset(p, preview)
  const fixed = choice?.kind && choice.kind !== 'extra' ? choice.kind : ''
  const list = assetFilter(p, p.assets, {
    query: q,
    kind: fixed || type,
    review,
    shot: scope === 'current' ? s?.id : '',
  }).filter((a) => {
    if (choice?.kind === 'extra' && a.kind === 'audio') return false
    if (scope === 'unused') return p.music !== a.id && ![...byShot.values()].some((ids) => ids.has(a.id))
    if (scope === 'generated') return !!a.recipe
    if (scope === 'imported') return !a.recipe
    return true
  })
  const exit = () => (close ? close() : show(''))
  function pick(a: Asset) {
    if (choice) {
      choice.onPick(a)
      exit()
    } else inspect(a.id)
  }
  return (
    <Overlay title={choice?.title || '素材库'} onClose={exit} wide>
      <div className="row">
        <Find q={q} set={set} label="搜索文件名、角色或审核意见" />
        <button
          className="icon"
          aria-label="打开收件箱"
          data-hint="打开收件箱"
          onClick={() => act('open_folder', { project: p.id, place: 'inbox' })}
        >
          <FolderOpen />
        </button>
        <UploadButton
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
          <option value="current">本镜相关</option>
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
            {a.kind === 'audio' && <Audition track={a} />}
            <div className="row">
              <Badge value={a.review} />
              <button disabled={!!choice && a.review === 'changes'} className="link" onClick={() => pick(a)}>
                {choice ? '选用' : '查看'}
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
              <video controls src={media(p, selected.id)} />
            )}
          </div>
          <small>
            {selected.width ? selected.width + ' × ' + selected.height + '　' : ''}关联镜头　
            {p.shots
              .map((v, i) => (byShot.get(v.id)?.has(selected.id) ? pad(i + 1) : ''))
              .filter(Boolean)
              .join('、') || '暂无'}
          </small>
          {selected.recipe && (
            <details>
              <summary>生成原文</summary>
              <pre>{selected.recipe}</pre>
            </details>
          )}
          <ReviewBar media={selected} key={selected.id} />
          {choice && (
            <button
              disabled={selected.review === 'changes'}
              className="primary"
              onClick={() => pick(selected)}
            >
              选用此素材
            </button>
          )}
        </Overlay>
      )}
    </Overlay>
  )
}
function Audition({ track }: { track: Asset }) {
  const { p, notify } = useStudio()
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
function Listen({ voice }: { voice: Voice }) {
  const { p } = useStudio()
  const a = asset(p, voice.audio)
  return a ? (
    <div className="listen">
      <span className="ell">{a.name}</span>
      <Audition key={a.id} track={a} />
    </div>
  ) : (
    <small>尚未选择音色</small>
  )
}
export function Cast() {
  const { p, act, show } = useStudio()
  const [list, set] = useState<Voice[]>(() => {
    const result = [...(p.cast || [])]
    for (const s of p.shots)
      for (const v of bindingOf(p, s).voices) {
        if (!result.some((c) => c.role === v.role) && !/^角色 \d+$/.test(v.role)) result.push({ ...v })
      }
    return result.length ? result : [{ role: '', audio: '' }]
  })
  const [choice, pick] = useState<Choice>(),
    [apply, batch] = useState(true)
  function edit(i: number, patch: Partial<Voice>) {
    set((v) => v.map((x, j) => (i === j ? { ...x, ...patch } : x)))
  }
  return (
    <Modal title="全片角色音色" wide>
      <p>用分镜对白中的角色名匹配音色。按「角色名：台词」填写对白，换说话顺序时音色也会跟着调整。</p>
      {list.map((v, i) => (
        <div className="cast-line" key={i}>
          <input placeholder="角色名" value={v.role} onChange={(e) => edit(i, { role: e.target.value })} />
          <Listen voice={v} />
          <button
            onClick={() =>
              pick({ title: '选择音色', kind: 'audio', onPick: (a) => edit(i, { audio: a.id }) })
            }
          >
            <Mic2 />
            {v.audio ? '换音色' : '选择音色'}
          </button>
          <button className="icon" aria-label="移除角色" onClick={() => set(list.filter((_, j) => i !== j))}>
            <Trash2 />
          </button>
        </div>
      ))}
      <button onClick={() => set([...list, { role: '', audio: '' }])}>
        <Plus />
        添加角色
      </button>
      <label className="switch">
        <input type="checkbox" checked={apply} onChange={(e) => batch(e.target.checked)} />
        为已有同名角色补齐空缺音色，保留单镜选择
      </label>
      <div className="end">
        <button onClick={() => show('')}>取消</button>
        <button
          className="primary"
          onClick={async () => {
            if (await act('set_cast', { project: p.id, cast: list, apply }, '已保存角色音色')) show('')
          }}
        >
          保存角色表
        </button>
      </div>
      {choice && <Library choice={choice} close={() => pick(undefined)} />}
    </Modal>
  )
}
export function ModeSelect({ mode, change }: { mode: Shot['mode']; change: (v: Shot['mode']) => void }) {
  return (
    <div className="filters mode-choices">
      {(['reference', 'frames', 'text'] as const).map((m, i) => (
        <button key={m} className={mode === m ? 'active' : ''} onClick={() => change(m)}>
          {['多参考', '首尾帧', '纯文字'][i]}
        </button>
      ))}
    </div>
  )
}
export function ModeHint({ mode }: { mode: Shot['mode'] }) {
  return (
    <small>
      {
        {
          reference: '按顺序发送图片、视频和角色音色。首尾图只引导构图。',
          frames: '精确指定起止画面。此模式只发送首帧和可选尾帧，音色留在项目中。',
          text: '只发送提示词，已绑定的素材会保留。',
        }[mode]
      }
    </small>
  )
}
function PictureJob({ target, close }: { target: Target; close: () => void }) {
  const { p, s, act, show } = useStudio()
  const plan = stillPlan(p, s, target)
  const [text, edit] = useState(plan.prompt),
    [quality, select] = useState('standard'),
    [busy, set] = useState(false)
  const [seed, random] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0])
  return (
    <Overlay wide title={'生成' + names[target] + ' · ' + s.title} onClose={close}>
      <p>
        {target === 'first'
          ? '先展示动作发生前的姿态，避免角色提前反应。'
          : target === 'last'
            ? '表现动作完成后的姿态，便于与下一镜衔接。'
            : '生成人物或场景的参考图，完成后选择是否用于本镜。'}
      </p>
      <Field name="图片生成原文">
        <textarea rows={6} className="raw" value={text} onChange={(e) => edit(e.target.value)} />
      </Field>
      <small>
        参考图　{plan.refs.map((id) => asset(p, id)?.name).join(' · ') || '未绑定'}　·　每次生成都会保留原图
      </small>
      <div className="row">
        <select aria-label="生图清晰度" value={quality} onChange={(e) => select(e.target.value)}>
          <option value="draft">试拍</option>
          <option value="standard">标准</option>
          <option value="large">高清</option>
        </select>
        <input type="number" aria-label="种子" value={seed} onChange={(e) => random(+e.target.value)} />
        <button onClick={() => random(crypto.getRandomValues(new Uint32Array(1))[0])}>
          <RefreshCw />
          换种子
        </button>
      </div>
      {plan.warn
        .filter((w) => w.includes('本地规则') || w.includes('缺少具体'))
        .map((w) => (
          <small key={w} className="amber">
            {w}
          </small>
        ))}
      <div className="end">
        <button onClick={close}>取消</button>
        <button
          disabled={!text.trim() || busy}
          className="primary"
          onClick={async () => {
            set(true)
            const r = await act(
              'generate_shot',
              {
                project: p.id,
                shot: s.id,
                kind: 'image',
                target,
                imagePrompt: text,
                imageSeed: seed,
                quality,
              },
              '生图任务已加入队列',
            )
            set(false)
            if (r) {
              close()
              show('任务队列')
            }
          }}
        >
          <Sparkles />
          生成{names[target]}
        </button>
      </div>
    </Overlay>
  )
}
export function Prepare() {
  const { p, s, act, show, go, inspect } = useStudio()
  const current = useRef({ p, s })
  current.current = { p, s }
  const [choice, pick] = useState<Choice>(),
    [job, paint] = useState<Target>()
  const b = bindingOf(p, s)
  async function save(binding: Binding, mode = s.mode) {
    const rev = JSON.stringify(s) === JSON.stringify(current.current.s) ? current.current.p.rev : p.rev
    return act(
      'edit_shot',
      { project: p.id, shot: s.id, revision: rev, values: { binding, mode } },
      '已更新素材',
    )
  }
  function place(slot: 'first' | 'last', id: string) {
    const next = { ...b, [slot]: id, extras: b.extras.filter((v) => v !== id) }
    if (id && slot === 'first' && b.last === id) next.last = b.first
    if (id && slot === 'last' && b.first === id) next.first = b.last
    return save(next, id && s.mode === 'text' ? 'frames' : s.mode)
  }
  function voice(i: number, v: Voice) {
    const voices = [...b.voices]
    voices[i] = v
    return save({ ...b, voices }, v.audio ? 'reference' : s.mode)
  }
  const prev = p.shots[p.shots.indexOf(s) - 1]
  const last = prev && bindingOf(p, prev).last
  const candidates = s.images.map((id) => asset(p, id)).filter((a) => !!a)
  const personas = speakers(s)
  return (
    <div className="flow">
      <ShotRail />
      <main className="work-area">
        <ShotHeader />
        <div className="scroll work-body" key={s.id}>
          <NoteLink />
          <details className="scene-copy">
            <summary>{s.description || '填写画面与动作'}</summary>
            <p>{s.description}</p>
            {s.notes && <small>{s.notes}</small>}
          </details>
          {s.dialogue && <blockquote>{s.dialogue}</blockquote>}
          <div className="row">
            <h3>首尾画面</h3>
            <div className="row">
              {last && last !== b.first && (
                <button className="link" onClick={() => place('first', last)}>
                  沿用上镜尾帧
                </button>
              )}
              <button className="link" onClick={() => show('素材库')}>
                <Images />
                素材库 · {p.assets.length}
              </button>
              <UploadButton label="导入" />
            </div>
          </div>
          <div className="pictures">
            {(['first', 'last'] as const).map((key) => {
              const id = b[key],
                a = asset(p, id)
              const choose = () =>
                pick({ title: '选择' + names[key], kind: 'image', onPick: (v) => place(key, v.id) })
              return (
                <section className="frame-card" key={key}>
                  <div className="frame-top">
                    <span>{names[key]}</span>
                    <small>{key === 'first' ? '动作前' : '动作后 · 可选'}</small>
                    {a && (
                      <button
                        className="icon"
                        aria-label={'解除' + names[key]}
                        onClick={() => place(key, '')}
                      >
                        <X />
                      </button>
                    )}
                  </div>
                  <button
                    className="frame-image"
                    aria-label={a ? '预览' + names[key] : '选择' + names[key]}
                    onClick={a ? () => inspect(id) : choose}
                  >
                    {a ? (
                      <>
                        <img className="wash" src={media(p, id, true)} />
                        <img className="full" src={media(p, id)} />
                        <span>{a.name}</span>
                      </>
                    ) : (
                      <BlankSlot />
                    )}
                  </button>
                  <div className="frame-ops">
                    <button onClick={choose}>
                      <Images />
                      {a ? '换图' : '选素材'}
                    </button>
                    <button onClick={() => paint(key)}>
                      <Sparkles />
                      {a ? '重做' : '生成'}
                      {names[key]}
                    </button>
                  </div>
                </section>
              )
            })}
            <button
              className="swap"
              aria-label="互换首尾帧"
              disabled={!b.first && !b.last}
              onClick={() => save({ ...b, first: b.last, last: b.first })}
            >
              <ArrowLeftRight />
            </button>
          </div>
          {candidates.length > 0 && (
            <div className="candidates">
              {candidates.map((a) => (
                <div key={a.id}>
                  <button onClick={() => inspect(a.id)}>
                    <img src={media(p, a.id, true)} />
                  </button>
                  <div>
                    <small>{a.target ? names[a.target] + '候选' : '本镜图片'}</small>
                    <div className="row">
                      <button className="link" onClick={() => place('first', a.id)}>
                        用作首帧
                      </button>
                      <button className="link" onClick={() => place('last', a.id)}>
                        用作尾帧
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="row">
            <h3>角色音色</h3>
            <button className="link" onClick={() => show('角色音色')}>
              <Users />
              管理全片角色
            </button>
          </div>
          {b.voices.map((v, i) => (
            <div className="voice-row" key={i + v.role}>
              <span className="person">
                <Mic2 />
              </span>
              <div className="speaker">
                {p.cast?.length ? (
                  <select
                    value={v.role}
                    aria-label="角色"
                    onChange={(e) => voice(i, p.cast!.find((c) => c.role === e.target.value) || v)}
                  >
                    {!p.cast.some((c) => c.role === v.role) && <option>{v.role}</option>}
                    {p.cast.map((c) => (
                      <option key={c.role}>{c.role}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    defaultValue={v.role}
                    aria-label="角色名"
                    onBlur={(e) => {
                      const name = e.currentTarget.value.trim()
                      if (name && name !== v.role) voice(i, { ...v, role: name })
                    }}
                  />
                )}
              </div>
              <Listen voice={v} />
              <button
                onClick={() =>
                  pick({
                    title: v.role + ' · 选择音色',
                    kind: 'audio',
                    onPick: (a) => voice(i, { ...v, audio: a.id }),
                  })
                }
              >
                {v.audio ? '更换' : '选音色'}
              </button>
              <button
                className="icon"
                aria-label="清除音色"
                onClick={() =>
                  save({
                    ...b,
                    voices: personas.includes(v.role)
                      ? b.voices.map((w, j) => (j === i ? { ...w, audio: '' } : w))
                      : b.voices.filter((_, j) => i !== j),
                  })
                }
              >
                <X />
              </button>
            </div>
          ))}
          <div className="row wrap">
            <button
              className="link"
              onClick={() => {
                let n = 1
                while (b.voices.some((v) => v.role === '角色 ' + n)) n++
                const v = p.cast?.find((v) => !b.voices.some((x) => x.role === v.role)) || {
                  role: '角色 ' + n,
                  audio: '',
                }
                voice(b.voices.length, v)
              }}
            >
              <Plus />
              添加角色
            </button>
            <small>选择音色后会启用多参考。多人对白请标明角色名。</small>
          </div>
          <div className="line" />
          <div className="row">
            <h3>人物、场景与动作参考</h3>
            <button className="link" onClick={() => paint('reference')}>
              <Sparkles />
              生成参考图
            </button>
          </div>
          <div className="extra-list">
            {b.extras.map((id) => (
              <div key={id}>
                <button onClick={() => inspect(id)}>
                  <img src={media(p, id, true)} />
                </button>
                <button
                  aria-label="移除参考"
                  onClick={() => save({ ...b, extras: b.extras.filter((x) => x !== id) })}
                >
                  <X />
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                pick({
                  title: '选择图片或视频',
                  kind: 'extra',
                  onPick: (a) => save({ ...b, extras: [...b.extras, a.id] }, 'reference'),
                })
              }
            >
              <ImagePlus />
              添加参考
            </button>
          </div>
        </div>
      </main>
      <aside className="flow-detail">
        <div className="scroll stack" key={s.id}>
          <h3>
            <SlidersHorizontal />
            生成方式
          </h3>
          <ModeSelect mode={s.mode} change={(m) => save(b, m)} />
          <ModeHint mode={s.mode} />
          <div className="line" />
          <Assessment />
          <button onClick={() => go('分镜')}>
            <Check />
            返回分镜表
          </button>
        </div>
        <footer>
          <button className="primary" onClick={() => go('视频生成')}>
            <Video />
            检查 H3 原文
            <ArrowRight />
          </button>
        </footer>
      </aside>
      {choice && <Library choice={choice} close={() => pick(undefined)} />}
      {job && <PictureJob target={job} close={() => paint(undefined)} />}
    </div>
  )
}
