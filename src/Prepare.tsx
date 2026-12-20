import { useState, useRef } from 'react'
import { Library, Audition, type Choice } from './Assets'
import { RequestPicture, names, ImageLink } from './ImageDesk'
import {
  ArrowRight,
  Check,
  Images,
  ImagePlus,
  Mic2,
  Plus,
  Sparkles,
  Users,
  Video,
  X,
  SlidersHorizontal,
  ArrowLeftRight,
} from 'lucide-react'
import { asset, type Binding, type Shot, type Voice, type Target } from '../studio/types'
import { bindingOf, castFor, speakers } from '../studio/prep'
import { useStudio, media, UploadButton } from './ui'
import { Assessment, ShotRail, ShotHeader, BlankSlot, NoteLink } from './Board'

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
          reference:
            '按顺序发送图片、视频和角色音色。首尾图只引导构图。单人三图可依次添加定妆、神态和环境，首尾留空。',
          frames: '精确指定起止画面。此模式只发送首帧和可选尾帧，音色留在项目中。',
          text: '只发送提示词，已绑定的素材会保留。',
        }[mode]
      }
    </small>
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
    voices[i] = { role: v.role, audio: v.audio }
    return save({ ...b, voices }, v.audio ? 'reference' : s.mode)
  }
  const prev = p.shots[p.shots.indexOf(s) - 1]
  const last = prev && bindingOf(p, prev).last
  const candidates = s.images
    .map((id) => asset(p, id))
    .filter((a) => !!a)
    .filter((a) => !a.archived)
  const personas = speakers(s)
  const cast = castFor(p, s)
  const selected = new Set(cast.map((c) => c.role))
  function applyCast() {
    const extra = cast
      .flatMap((c) => (c.portrait ? [c.portrait.id] : []))
      .filter((id) => id !== b.first && id !== b.last)
    return save(
      {
        ...b,
        extras: [...new Set([...b.extras, ...extra])],
        voices: b.voices.map((v) => ({
          role: v.role,
          audio: v.audio || cast.find((c) => c.role === v.role)?.voice?.id || '',
        })),
      },
      'reference',
    )
  }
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
            <div className="row">
              <h3>首尾画面</h3>
              <ImageLink shot={s} />
            </div>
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
                      {a.target === 'reference' && (
                        <button
                          className="link"
                          disabled={
                            b.extras.includes(a.id) ||
                            b.first === a.id ||
                            b.last === a.id ||
                            a.review === 'changes'
                          }
                          onClick={() => save({ ...b, extras: [...b.extras, a.id] }, 'reference')}
                        >
                          加参考
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="row">
            <h3>出镜角色与音色</h3>
            <button className="link" onClick={() => show('角色音色')}>
              <Users />
              管理全片角色
            </button>
          </div>
          {!!p.cast?.length && (
            <div className="casting">
              <div className="row left wrap">
                {p.cast.map((c) => {
                  const fixed = personas.includes(c.role) || b.voices.some((v) => v.role === c.role)
                  const on = selected.has(c.role)
                  const roles = s.roles || []
                  return (
                    <button
                      key={c.role}
                      className={on ? 'role-chip on' : 'role-chip'}
                      aria-pressed={on}
                      disabled={fixed}
                      onClick={() =>
                        act('edit_shot', {
                          project: p.id,
                          shot: s.id,
                          values: { roles: on ? roles.filter((r) => r !== c.role) : [...roles, c.role] },
                        })
                      }
                    >
                      {c.portraitConfirmed && c.portrait ? (
                        <img src={media(p, c.portrait, true)} />
                      ) : (
                        <Users />
                      )}
                      {c.role}
                      {on && <Check />}
                    </button>
                  )
                })}
              </div>
              <div className="row wrap">
                <small>对白角色自动关联。点选无台词角色，生图时也会带上定妆照。</small>
                <button
                  className="link"
                  disabled={
                    !cast.some(
                      (c) => c.portrait || (c.voice && b.voices.some((v) => v.role === c.role && !v.audio)),
                    )
                  }
                  onClick={applyCast}
                >
                  套用定妆与音色
                </button>
              </div>
            </div>
          )}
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
                    onChange={(e) => {
                      const role = e.target.value
                      voice(i, { role, audio: castFor(p).find((c) => c.role === role)?.voice?.id || '' })
                    }}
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
                voice(b.voices.length, {
                  role: v.role,
                  audio: castFor(p).find((c) => c.role === v.role)?.voice?.id || '',
                })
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
      {job && <RequestPicture shot={s} target={job} close={() => paint(undefined)} />}
    </div>
  )
}
