import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Film, Play, Flag } from 'lucide-react'
import type { Asset, Project } from '../studio/types'
import type { inspectVideo } from '../studio/video-review'
import { Overlay } from './Overlay'
import { api, media } from './ui'
import './frame-review.css'

type Page = Awaited<ReturnType<typeof inspectVideo>>
type Clip = { p: Project; source: Asset }
type Mode = { fps?: number; format: 'jpeg' | 'png' }
type Position = { at: number } | { offset: number; select?: number }

export function FrameReview({ p, source, player }: Clip & { player: RefObject<HTMLVideoElement | null> }) {
  const [at, open] = useState<number>()
  if (p.id === 'global' || source.kind !== 'video' || source.archived) return null
  return (
    <>
      <button
        type="button"
        onClick={() => {
          player.current?.pause()
          open(Math.min(source.duration, player.current?.currentTime || 0))
        }}
      >
        <Film />
        逐帧审片
      </button>
      {at !== undefined &&
        createPortal(
          <Overlay title="逐帧审片" wide onClose={() => open(undefined)}>
            <Sequence p={p} source={source} initial={at} />
          </Overlay>,
          document.body,
        )}
    </>
  )
}

function Sequence({ p, source, initial }: Clip & { initial: number }) {
  const [page, update] = useState<Page>()
  const [i, select] = useState(0)
  const [mark, setMark] = useState<{ frame: number; time: number; image: string }>()
  const [split, compare] = useState(true)
  const [loading, wait] = useState(true)
  const [playing, play] = useState(false)
  const [message, error] = useState('')
  const [drag, preview] = useState<number>()
  const request = useRef(0)
  const player = useRef<HTMLVideoElement>(null)
  const r = page?.report
  const mode: Mode = { fps: typeof r?.fps === 'number' ? r.fps : undefined, format: r?.format ?? 'jpeg' }
  const position = (r?.offset ?? 0) + i
  const frame = r?.frames[i] ?? 0
  const time = r?.times[i] ?? initial
  const url = (n: number) => 'data:image/' + mode.format + ';base64,' + page?.images[n]
  async function load(location: Position, options = mode) {
    const token = ++request.current
    wait(true)
    error('')
    try {
      const args = {
        project: p.id,
        asset: source.id,
        ...options,
        includeAudio: false,
        pageSize: options.format === 'png' ? 4 : 12,
        shortSide: options.format === 'png' ? 544 : 448,
      }
      const read = (where: { at: number } | { offset: number }): Promise<Page> =>
        api('inspect_video', { ...args, ...where })
      let result = await read('at' in location ? location : { offset: location.offset })
      if (token !== request.current) return
      const target = 'select' in location ? location.select : undefined
      // A high-detail page can shrink to fit the byte limit. Keep the requested sample visible.
      if (target != null && target >= result.report.offset + result.images.length) {
        result = await read({ offset: target })
      }
      if (token !== request.current) return
      update(result)
      select(target == null ? result.report.focus : target - result.report.offset)
    } catch (e) {
      if (token === request.current) error((e as Error).message)
    } finally {
      if (token === request.current) wait(false)
    }
  }
  useEffect(() => {
    void load({ at: initial })
    return () => {
      request.current++
    }
  }, [])
  function go(target: number) {
    if (!r || loading || playing || target < 0 || target >= r.samples) return
    if (target >= r.offset && target < r.offset + r.frames.length) select(target - r.offset)
    else
      void load({
        offset: target < r.offset ? Math.max(0, target - r.frames.length + 1) : target,
        select: target,
      })
  }
  useEffect(() => {
    if (drag == null) return
    const timer = setTimeout(() => {
      preview(undefined)
      go(drag)
    }, 110)
    return () => clearTimeout(timer)
  }, [drag])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (playing || (event.target as HTMLElement)?.closest('input,select,video')) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      event.stopPropagation()
      go(position + (event.key === 'ArrowRight' ? 1 : -1))
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  async function replay(rate: number) {
    const v = player.current
    if (!v) return
    if (!playing) v.currentTime = time
    v.playbackRate = rate
    play(true)
    try {
      await v.play()
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        play(false)
        error('浏览器未能播放原片，仍可逐帧查看。')
      }
    }
  }
  function resume() {
    const v = player.current
    if (!v || !r) return
    v.pause()
    play(false)
    void load({ at: Math.min(v.currentTime, r.duration) })
  }
  const blocked = playing || loading
  const pair = !playing && split && mark && mark.frame !== frame
  return (
    <div className="frame-review" aria-busy={loading}>
      <div className="row wrap">
        <strong className="grow ell" title={source.name}>
          {source.name}
        </strong>
        {r && (
          <small>
            原片 {r.sourceFrames} 帧 · {r.duration.toFixed(3)} 秒
            {r.sourceFps ? ' · 平均 ' + +r.sourceFps.toFixed(3) + ' fps' : ''} ·{' '}
            {r.hasAudio ? '含原声' : '无声'}
          </small>
        )}
      </div>
      {message && (
        <div className="row wrap" role="alert">
          <span className="grow">{message}</span>
          <button onClick={() => load({ at: time })}>重试</button>
        </div>
      )}
      <div className={'frame-viewer' + (pair ? ' frame-pair' : '')}>
        <video
          hidden={!playing}
          ref={player}
          controls
          playsInline
          preload="metadata"
          src={media(p, source.id)}
        />
        {pair && (
          <>
            <img className="mark-image" src={mark.image} alt={'起点第 ' + mark.frame + ' 帧'} />
            <span className="mark-caption">
              起点 F{mark.frame}　{mark.time.toFixed(3)} s
            </span>
          </>
        )}
        {page && !playing && <img src={url(i)} alt={'原片第 ' + frame + ' 帧'} />}
        {r && !playing && (
          <output>
            F{frame}　{time.toFixed(3)} s
          </output>
        )}
        {loading && <span role="status">读取原片…</span>}
      </div>
      {r && (
        <>
          <div className="row wrap frame-controls">
            <div className="row">
              {[undefined, 12, 8].map((fps) => (
                <button
                  key={fps ?? 0}
                  disabled={blocked}
                  aria-pressed={mode.fps === fps}
                  onClick={() => load({ at: time }, { ...mode, fps })}
                >
                  {fps ? fps + ' fps' : '原生逐帧'}
                </button>
              ))}
              <button
                disabled={blocked}
                aria-pressed={mode.format === 'png'}
                onClick={() =>
                  load({ at: time }, { ...mode, format: mode.format === 'png' ? 'jpeg' : 'png' })
                }
              >
                PNG 细查
              </button>
              {mark && (
                <button disabled={blocked} aria-pressed={split} onClick={() => compare(!split)}>
                  对照起点
                </button>
              )}
            </div>
            <div className="row">
              {[1, 0.5, 0.25].map((rate) => (
                <button key={rate} disabled={loading} onClick={() => replay(rate)}>
                  {rate === 1 ? (
                    <>
                      <Play />
                      原速回放
                    </>
                  ) : (
                    rate + '×'
                  )}
                </button>
              ))}
              {playing && (
                <button className="primary" onClick={resume}>
                  回到逐帧
                </button>
              )}
            </div>
          </div>
          {!playing && (
            <>
              <div
                className="frame-strip"
                style={{
                  gridTemplateColumns: 'repeat(' + Math.max(4, r.frames.length) + ', minmax(0, 1fr))',
                }}
              >
                {r.frames.map((f, k) => (
                  <button
                    key={f}
                    disabled={loading}
                    aria-pressed={i === k}
                    title={'第 ' + f + ' 帧 · ' + r.times[k].toFixed(6) + ' 秒'}
                    onClick={() => select(k)}
                  >
                    <img src={url(k)} alt="" />
                    <span>F{f}</span>
                  </button>
                ))}
              </div>
              <input
                type="range"
                aria-label="审片位置"
                min={0}
                max={r.samples - 1}
                disabled={loading}
                value={drag ?? position}
                onChange={(e) => preview(e.target.valueAsNumber)}
              />
              <div className="row wrap frame-controls">
                <div className="row">
                  <button disabled={loading || position === 0} onClick={() => go(position - 1)}>
                    <ChevronLeft />
                    {mode.fps ? '上一张' : '上一帧'}
                  </button>
                  <button disabled={loading || position === r.samples - 1} onClick={() => go(position + 1)}>
                    {mode.fps ? '下一张' : '下一帧'}
                    <ChevronRight />
                  </button>
                  <form
                    key={frame}
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const n = Number(new FormData(e.currentTarget).get('frame'))
                      const size = mode.format === 'png' ? 4 : 12
                      const start = Math.max(0, Math.min(n - Math.floor(size / 2), r.sourceFrames - size))
                      void load({ offset: start, select: n }, { ...mode, fps: undefined })
                    }}
                  >
                    <input
                      aria-label="原片帧号"
                      name="frame"
                      type="number"
                      required
                      min={0}
                      max={r.sourceFrames - 1}
                      defaultValue={frame}
                      disabled={loading}
                    />
                    <button disabled={loading}>跳帧</button>
                  </form>
                </div>
                <div className="row">
                  {mark && (
                    <strong>
                      F{mark.frame} → F{frame}　{Math.abs(frame - mark.frame)} 帧 ·{' '}
                      {Math.abs(mark.time - time).toFixed(3)} 秒
                    </strong>
                  )}
                  <button
                    onClick={() => setMark(mark ? undefined : { frame, time, image: url(i) })}
                    disabled={loading}
                  >
                    <Flag />
                    {mark ? '清除起点' : '标记起点'}
                  </button>
                </div>
              </div>
              <small>
                {mode.fps ? '抽样快看，跳帧会切回原生逐帧' : '帧号从 0 开始'}　·　← → 切换画面　·　
                {(drag ?? position) + 1} / {r.samples}　·　只读，不改变剪点和审核
              </small>
            </>
          )}
        </>
      )}
    </div>
  )
}
