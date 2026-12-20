import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Layers, Trash2 } from 'lucide-react'
import { asset, takeNumber, type Asset, type Project, type Shot } from '../studio/types'
import { retainedTakes } from '../studio/take-usage'
import { media, pad, useStudio } from './ui'
import { Overlay } from './Overlay'
import './takes.css'

export function takeLabel(s: Shot, id: string) {
  return 'V' + pad(takeNumber(s, id))
}

export function versionNote(a: Asset) {
  if (a.repair) return '· 修复'
  if (a.generation?.continuity) return a.generation.continuity.mode === 'extend' ? '· 续拍' : '· 长镜'
  if (a.generation?.pose) return '· 重绘'
  if (a.parent) return '· 超分'
  return a.generation ? '· ' + (a.generation.split?.mode ?? '单采') : ''
}

type Removal = {
  p: Project
  s: Shot
  storage: string
  takes: string[]
  kept: Set<string>
}

// Freeze the IDs, displayed take numbers, current cut and workspace at the first click.
export function useTakeRemoval(after?: () => void) {
  const { p, s, state, act, notify } = useStudio()
  const [plan, setPlan] = useState<Removal>()
  const [busy, setBusy] = useState(false)
  const storage = state.projects.find((item) => item.id === p.id)?.storage
  function request(takes: string[]) {
    if (!storage || !takes.length || busy) return
    setPlan({ p, s, storage, takes, kept: retainedTakes(p, s, takes) })
  }
  const stale =
    plan && (plan.p.id !== p.id || plan.s.id !== s.id || plan.storage !== storage || plan.p.rev !== p.rev)
  const current = plan?.takes.includes(plan.s.take)
  async function submit() {
    if (!plan || stale || busy) return
    setBusy(true)
    try {
      const result = await act('delete_takes', {
        project: plan.p.id,
        shot: plan.s.id,
        storage: plan.storage,
        revision: plan.p.rev,
        takes: plan.takes,
        confirm: true,
        ...(current ? { clearCurrent: plan.s.take } : {}),
      })
      if (!result) return
      const notes = ['已移除 ' + result.removed + ' 个版本']
      if (current) notes.push('本镜待选片')
      if (result.keptMedia) notes.push('保留 ' + result.keptMedia + ' 份仍被引用的素材')
      if (result.cleanupPending?.length) notes.push('待清理文件 ' + result.cleanupPending.join('、'))
      notify(notes.join(' · '))
      setPlan(undefined)
      after?.()
    } finally {
      setBusy(false)
    }
  }
  const close = () => !busy && setPlan(undefined)
  const confirm =
    plan &&
    createPortal(
      <Overlay title={'删除 ' + plan.takes.length + ' 个视频版本？'} onClose={close}>
        <strong className="ell">
          {plan.p.title}　/　{plan.s.title}
        </strong>
        <div className="take-confirm scroll">
          {plan.takes.map((id) => (
            <div className="row" key={id}>
              <strong>{takeLabel(plan.s, id)}</strong>
              <span className="grow ell" title={asset(plan.p, id)?.name}>
                {asset(plan.p, id)?.name}
              </span>
              <small>{id.slice(0, 8)}</small>
              {id === plan.s.take && <span className="badge changes">当前选片</span>}
              {plan.kept.has(id) && <span className="badge approved">保留素材</span>}
            </div>
          ))}
        </div>
        {current && (
          <strong className="warn">包含当前选片。本镜将变为未选片，需要重新选择或拍摄，不会自动替换。</strong>
        )}
        <p>
          将从本分镜移除所选版本及对应剪点和评片记录。
          {plan.takes.length > plan.kept.size &&
            '永久删除 ' + (plan.takes.length - plan.kept.size) + ' 份项目内视频。'}
          {plan.kept.size > 0 && '另有 ' + plan.kept.size + ' 份仍被引用，素材库会保留原片。'}
          此操作无法撤销。
        </p>
        {stale && <p className="warn">项目已更新，请取消后重新核对。</p>}
        <div className="end">
          <button disabled={busy} autoFocus onClick={close}>
            取消
          </button>
          <button className="red" disabled={busy || stale} onClick={submit}>
            {busy ? '正在删除…' : '确认删除'}
          </button>
        </div>
      </Overlay>,
      document.body,
    )
  return { request, confirm }
}

export function ManageTakes({ pause, blocked }: { pause?: () => void; blocked?: string }) {
  const { p, s } = useStudio()
  const [open, show] = useState(false)
  const [preview, view] = useState('')
  const [selected, select] = useState<string[]>([])
  const video = useRef<HTMLVideoElement>(null)
  const { request, confirm } = useTakeRemoval(() => select([]))
  if (!s.takes.length) return null
  const ids = s.takes.filter((id) => selected.includes(id))
  const id = s.takes.includes(preview) ? preview : s.takes[0]
  const a = asset(p, id)
  function remove(takes: string[]) {
    video.current?.pause()
    request(takes)
  }
  return (
    <>
      <button
        className="link take-open"
        aria-label="管理视频版本"
        onClick={() => {
          pause?.()
          view(s.take || s.takes[0])
          select([])
          show(true)
        }}
      >
        <Layers /> 管理版本 · {s.takes.length}
      </button>
      {open &&
        createPortal(
          <Overlay title="管理视频版本" wide onClose={() => show(false)}>
            <div className="take-manager">
              <div className="row">
                <strong className="grow ell" title={s.title}>
                  {s.title}
                </strong>
                <small>{s.takes.length} 个版本</small>
                <button
                  className="link"
                  disabled={!!blocked || !s.takes.some((v) => v !== s.take)}
                  onClick={() => select(s.takes.filter((v) => v !== s.take))}
                >
                  全选未选用版本
                </button>
              </div>
              <div className="take-columns">
                <div className="take-preview">
                  {a && (
                    <>
                      <video
                        key={id}
                        ref={video}
                        src={media(p, id)}
                        poster={media(p, id, true)}
                        preload="metadata"
                        controls
                        playsInline
                      />
                      <strong className="ell" title={a.name}>
                        {takeLabel(s, id)}　{a.name}
                      </strong>
                      <small>
                        {a.width}×{a.height} · {a.duration.toFixed(2)} 秒 {versionNote(a)}
                        {a.generation && ' · 种子 ' + a.generation.seed}
                      </small>
                      <small>
                        {new Date(a.created).toLocaleString()} · {id.slice(0, 8)}
                      </small>
                    </>
                  )}
                </div>
                <div className="take-list scroll">
                  {s.takes.map((key) => {
                    const item = asset(p, key)
                    const label = takeLabel(s, key)
                    return (
                      <div key={key} className={'take-row' + (ids.includes(key) ? ' marked' : '')}>
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + label + (key === s.take ? ' 当前选片' : '')}
                          disabled={!!blocked}
                          checked={ids.includes(key)}
                          onChange={(e) =>
                            select(e.target.checked ? [...ids, key] : ids.filter((v) => v !== key))
                          }
                        />
                        <button
                          className="take-play"
                          aria-pressed={id === key}
                          aria-label={'预览 ' + label}
                          onClick={() => view(key)}
                        >
                          <img src={media(p, key, true)} loading="lazy" alt="" />
                          <span className="take-info">
                            <span>
                              {label} {key === s.take && <span className="badge approved">当前选片</span>}
                            </span>
                            <small className="ell" title={item?.name}>
                              {item?.name || key}
                            </small>
                          </span>
                        </button>
                        <button
                          className="icon take-delete"
                          aria-label={'删除 ' + label}
                          data-hint={'删除 ' + label}
                          disabled={!!blocked}
                          onClick={() => remove([key])}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div className="row wrap">
                <small className="grow">{blocked || '点击缩略图预览，不会切换时间线选片。'}</small>
                {!!ids.length && (
                  <button className="link" onClick={() => select([])}>
                    清空选择
                  </button>
                )}
                <button
                  className={ids.length ? 'red' : ''}
                  disabled={!!blocked || !ids.length}
                  onClick={() => remove(ids)}
                >
                  <Trash2 /> 删除所选{ids.length ? ' · ' + ids.length : ''}
                </button>
              </div>
            </div>
          </Overlay>,
          document.body,
        )}
      {confirm}
    </>
  )
}
