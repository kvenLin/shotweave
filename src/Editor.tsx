import { DirectorLink } from './DirectorPanel'
import { reviewLabels } from '../studio/acting'
import { MotionStatus } from './Motion'
import {
  useState,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  type ComponentProps,
  type DragEvent,
  type RefObject,
} from 'react'
import {
  Clapperboard,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize,
  Film,
  Minus,
  Plus,
  Music2,
  ChevronRight,
  Scissors,
  Copy,
  Trash2,
  Image,
  MonitorPlay,
  SlidersHorizontal,
  GripVertical,
  Eye,
  Check,
  AudioLines,
} from 'lucide-react'
import { asset, tc, frame, duration, type Asset, type Shot } from '../studio/types'
import { samplingLabel } from '../studio/video'
import { sourceLevel, sequenceFrames, cutFrames, lyricLines } from '../studio/music'
import { useLayers } from './music/MusicLayers'
import { api, useStudio, media, pad, num, ReviewBar, UploadButton, Add, Badge, Empty } from './ui'
import { Generator } from './Generator'
import { Compare } from './Compare'
import { FrameReview } from './FrameReview'
import { ManageTakes, takeLabel, useTakeRemoval, versionNote } from './TakeManager'
import { usePreviewAudio } from './usePreviewAudio'
import type { transition } from '../studio/transition'

function TransitionReview({ pause }: { pause: () => void }) {
  const { p, s, read, act } = useStudio()
  const previous = p.shots[p.shots.findIndex((v) => v.id === s.id) - 1]
  const [pending, setPending] = useState(false)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof transition>> | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const box = dialog.current,
      audio = player.current
    if (!preview || !box || !audio) return
    const bytes = Uint8Array.from(atob(preview.audio), (x) => x.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
    audio.src = url
    box.showModal()
    return () => {
      audio.pause()
      URL.revokeObjectURL(url)
    }
  }, [preview])
  if (!previous?.take) return null
  const r = preview?.report
  return (
    <>
      <div className="row">
        <button
          className="grow"
          disabled={pending}
          onClick={async () => {
            setPending(true)
            const result = await read('inspect_transition', { project: p.id, revision: p.rev, shot: s.id })
            if (result && dialog.current) {
              pause()
              setPreview(result)
            }
            setPending(false)
          }}
        >
          <AudioLines />
          {pending ? '正在读取…' : '检查与前镜的衔接'}
        </button>
        <button
          className="link"
          onClick={() =>
            act('capture_reference', { project: p.id, shot: previous.id }, '前镜末帧已存入素材库')
          }
        >
          取前镜末帧
        </button>
      </div>
      <dialog ref={dialog} className="cut-preview" onClose={() => setPreview(null)}>
        {preview && r && (
          <>
            <div className="row">
              <strong className="grow">切点检查</strong>
              <button onClick={() => dialog.current?.close()}>关闭</button>
            </div>
            <p>
              上排 · {previous.title}　下排 · {s.title}　各从左往右
            </p>
            <img
              src={'data:image/png;base64,' + preview.image}
              alt="上方为前镜结尾，下方为本镜开头，均按播放顺序排列"
            />
            <p>
              原声在 {num(r.audioCut)} 秒切换，不含配乐。切点前后电平为 {r.previous.edgeDbfs} 和{' '}
              {r.next.edgeDbfs} dBFS。
            </p>
            <audio ref={player} controls preload="metadata" />
            <p className="dim">
              核对视线、手势、道具和环境声。同机位可参考缩略图亮度差 {r.lumaStep}，换机位时以实际表演为准。
            </p>
          </>
        )}
      </dialog>
    </>
  )
}

function Inspector({
  video,
  seek,
}: {
  video: RefObject<HTMLVideoElement | null>
  seek: (n: number) => void
}) {
  const { p, s, inspect, act, select, ask } = useStudio()
  const [generate, set] = useState(!s.take && !s.takes.length)
  const remove = useTakeRemoval()
  const a = asset(p, s.take)
  const observation = s.takeReviews?.[s.take]
  const range = observation?.range
  const different =
    range && (Math.abs(range.start - s.trimIn) > 0.001 || Math.abs(range.end - s.trimOut) > 0.001)
  async function cut(values: any) {
    return act('edit_cut', { project: p.id, shot: s.id, ...values })
  }
  function trim(key: 'trimIn' | 'trimOut', n: number) {
    const v = Math.max(0, frame(n))
    if (Number.isFinite(v) && v !== s[key]) cut({ [key]: v })
  }
  return (
    <aside className="inspector">
      <div className="tabs">
        <button className={!generate ? 'on' : ''} onClick={() => set(false)}>
          <Scissors />
          剪辑与审核
        </button>
        <button className={generate ? 'on' : ''} onClick={() => set(true)}>
          <SlidersHorizontal />
          画面生成
        </button>
      </div>
      {generate ? (
        <Generator />
      ) : (
        <>
          <div className="scroll inspect">
            <div className="row">
              <h3 className="grow ell">{s.title}</h3>
              <Badge value={s.review} />
            </div>
            <DirectorLink pause={() => video.current?.pause()} />
            {s.dialogue && <blockquote>{s.dialogue}</blockquote>}
            <details className="detail">
              <summary>
                <ChevronRight />
                画面描述与导演备注
              </summary>
              <p>{s.description || '尚未填写'}</p>
              <p>{s.notes}</p>
            </details>
            <div className="line" />
            <div className="row wrap take-tools">
              {s.takes.length ? (
                <ManageTakes pause={() => video.current?.pause()} />
              ) : (
                <strong className="grow">视频版本</strong>
              )}
              <Compare key={s.id} pause={() => video.current?.pause()} />
              <UploadButton shot={s.id} label="导入" />
            </div>
            {s.takes.length > 0 && (
              <div className="versions">
                {s.takes.map((id) => {
                  const a = asset(p, id)!
                  return (
                    <div className="take-thumb" key={id}>
                      <button
                        className={id === s.take ? 'chosen' : ''}
                        data-hint={a.name}
                        aria-label={a.name}
                        onClick={() => (id === s.take ? inspect(id) : cut({ take: id }))}
                      >
                        <img src={media(p, id, true)} />
                        <span>
                          {takeLabel(s, id)} {versionNote(a)}
                        </span>
                        {id === s.take && <Check />}
                      </button>
                      <button
                        className="take-trash"
                        aria-label={'删除 ' + takeLabel(s, id)}
                        data-hint={'删除 ' + takeLabel(s, id)}
                        onClick={() => {
                          video.current?.pause()
                          remove.request([id])
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
            {remove.confirm}
            <MotionStatus key={s.id} />
            <select aria-label="选择视频" value={s.take} onChange={(e) => cut({ take: e.target.value })}>
              <option value="" disabled>
                从素材库选择视频
              </option>
              {p.assets
                .filter((a) => a.kind === 'video')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}　{a.width}×{a.height}
                    {a.generation && ' · ' + samplingLabel(a.generation)}
                  </option>
                ))}
            </select>
            {a && (
              <>
                {observation && (
                  <details className="direction-note" key={s.take}>
                    <summary>
                      AI 评片 ·{' '}
                      {
                        { use: '建议采用', trim: '建议裁剪', retake: '建议补拍', check: '需要复核' }[
                          observation.recommendation
                        ]
                      }
                    </summary>
                    <p>
                      <b>表演　</b>
                      {observation.performance}
                    </p>
                    <p>
                      <b>原声　</b>
                      {observation.sound}
                    </p>
                    {Object.entries(reviewLabels).map(([key, label]) => {
                      const text = observation.observations?.[key as keyof typeof reviewLabels]
                      return text ? (
                        <p key={key}>
                          <b>{label}　</b>
                          {text}
                        </p>
                      ) : null
                    })}
                    {range && (
                      <div className="row">
                        <small className="grow">
                          {num(range.start)} – {num(range.end)} 秒
                        </small>
                        <button
                          className="link"
                          disabled={!different}
                          onClick={async () => {
                            if (await cut({ trimIn: range.start, trimOut: range.end })) seek(range.start)
                          }}
                        >
                          {different ? '应用建议切点' : '切点已匹配'}
                        </button>
                      </div>
                    )}
                  </details>
                )}
                <div className="line" />
                <div className="row">
                  <strong className="grow">裁剪</strong>
                  <small>{num(duration(s))} 秒</small>
                  <button
                    className="link"
                    onClick={() => cut({ trimIn: 0, trimOut: Math.floor((a.duration + 0.001) * 24) / 24 })}
                  >
                    重置
                  </button>
                </div>
                <div className="two" key={s.take + s.trimIn + '-' + s.trimOut}>
                  {(['trimIn', 'trimOut'] as const).map((k, i) => (
                    <div key={k}>
                      <div className="row">
                        <span className="dim">{i ? '出点' : '入点'} · 秒</span>
                        <button className="link" onClick={() => trim(k, video.current?.currentTime || 0)}>
                          取当前帧
                        </button>
                      </div>
                      <input
                        type="number"
                        min={0}
                        step={1 / 24}
                        max={a.duration}
                        defaultValue={num(s[k])}
                        onBlur={(e) => trim(k, e.target.valueAsNumber)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="row">
                  <button className="grow" onClick={() => seek(s.trimIn)}>
                    跳至入点
                  </button>
                  <button className="grow" onClick={() => seek(s.trimOut - 1 / 24)}>
                    跳至末帧
                  </button>
                </div>
                <div className="row" key={s.volume + ':' + sourceLevel(p, s)}>
                  <Volume2 />
                  <span>{sourceLevel(p, s) ? '原声' : '原声已静音'}</span>
                  <input
                    type="range"
                    className="grow"
                    min={0}
                    max={100}
                    disabled={!sourceLevel(p, s)}
                    defaultValue={sourceLevel(p, s) ? s.volume * 100 : 0}
                    onInput={(e) => {
                      if (video.current)
                        video.current.volume = (sourceLevel(p, s) * +e.currentTarget.value) / 100
                      e.currentTarget.nextElementSibling!.textContent = e.currentTarget.value + '%'
                    }}
                    onPointerUp={(e) => cut({ volume: +e.currentTarget.value / 100 })}
                    onKeyUp={(e) => cut({ volume: +e.currentTarget.value / 100 })}
                  />
                  <small>{sourceLevel(p, s) ? Math.round(s.volume * 100) : 0}%</small>
                </div>
                <FrameReview key={a.id} p={p} source={a} player={video} />
                <TransitionReview key={p.id + s.id + p.rev} pause={() => video.current?.pause()} />
              </>
            )}
            <div className="line" />
            <div className="row">
              <button
                className="link"
                onClick={async () => {
                  const r = await act('duplicate_shot', { project: p.id, shot: s.id })
                  if (r) select(r.shot)
                }}
              >
                <Copy />
                复制镜头
              </button>
              <button
                className="link danger"
                onClick={async () =>
                  (await ask(
                    '移除「' + s.title + '」？',
                    '这会从分镜表和时间线中移除这一镜。原始视频和图片仍保留在素材库。',
                    '移除镜头',
                    true,
                  )) && act('remove_shot', { project: p.id, shot: s.id })
                }
              >
                <Trash2 />
                移除镜头
              </button>
            </div>
          </div>
          <ReviewBar shot={s} />
        </>
      )}
    </aside>
  )
}
export function Wave({ file, audio, horizon }: { file: string; audio?: Asset; horizon?: number }) {
  const { p } = useStudio()
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!file) return
    let live = true
    const source: Promise<Float32Array> = audio
      ? api('music_wave', { project: p.id, asset: audio.id }).then((values: number[]) =>
          Float32Array.from(values, (x) => x / 255),
        )
      : fetch(file)
          .then((r) => r.arrayBuffer())
          .then((b) => new OfflineAudioContext(1, 1, 24000).decodeAudioData(b))
          .then((data) => data.getChannelData(0))
    source
      .then((arr) => {
        if (!live) return
        const target = canvas.current!,
          g = target.getContext('2d')!,
          w = target.width
        const visible = audio && horizon ? (arr.length * horizon) / audio.duration : arr.length
        g.clearRect(0, 0, w, target.height)
        g.fillStyle = '#6bc6b4'
        for (let x = 0; x < w; x += 3) {
          let peak = 0
          const first = Math.floor((x / w) * visible)
          if (first >= arr.length) break
          for (let k = first; k < Math.min(arr.length, ((x + 3) / w) * visible); k += audio ? 1 : 12)
            peak = Math.max(peak, Math.abs(arr[k] || 0))
          const h = Math.max(1, Math.min(27, peak * (audio ? 40 : 75)))
          g.fillRect(x, 15 - h / 2, 2, h)
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [file, p.id, audio?.id, audio?.duration, horizon])
  return <canvas ref={canvas} height={30} width={2048} />
}
// Even an identical seek can flush the decoder. Keep the prepared first frame on promotion.
function cue(v: HTMLVideoElement, at: number) {
  const position = () => {
    if (Math.abs(v.currentTime - at) > 0.001) v.currentTime = at
  }
  if (v.readyState) position()
  else v.addEventListener('loadedmetadata', position, { once: true })
  return () => v.removeEventListener('loadedmetadata', position)
}

export function Editor() {
  const { p, s, show, select, act, notify, panel, go } = useStudio()
  const openMusic = () => (p.mv ? go('音乐 MV') : show('配乐'))
  const [zoom, setZoom] = useState(1),
    [time, setTime] = useState(0),
    [muted, mute] = useState(false),
    [running, play] = useState(false)
  const [filter, setFilter] = useState('全部')
  const video = useRef<HTMLVideoElement>(null),
    standby = useRef<HTMLVideoElement>(null),
    music = useRef<HTMLAudioElement>(null),
    stage = useRef<HTMLDivElement>(null)
  const focus = useRef<HTMLButtonElement>(null)
  const routeAudio = usePreviewAudio()
  const layers = useLayers(p, p.mv?.tracks ?? [], muted)
  const pending = useRef<{ id: string; take: string; at: number; resume: boolean } | null>(null)
  const index = p.shots.indexOf(s)
  const upcoming = p.shots[index + 1]
  const lengthOf = (item: Shot) => (p.mv ? cutFrames(item) / 24 : duration(item))
  const total = p.mv ? sequenceFrames(p.shots) / 24 : p.shots.reduce((n, v) => n + duration(v), 0)
  const start = p.mv
    ? sequenceFrames(p.shots.slice(0, index)) / 24
    : p.shots.slice(0, index).reduce((n, v) => n + duration(v), 0)
  const clock = start + Math.max(0, Math.min(time - s.trimIn, duration(s)))
  const a = asset(p, s.take)
  const song = asset(p, p.music)
  const lyrics = useMemo(
    () => (p.mv?.lyrics && song ? lyricLines(p.mv.lyrics, song.duration) : []),
    [p.mv?.lyrics, song?.duration],
  )
  const line = lyrics.findLast((l) => l.at <= clock)
  const shots = p.shots.filter(
    (x) => filter === '全部' || (filter === '已通过' ? x.review === 'approved' : x.review !== 'approved'),
  )
  const still = s.images[0] || s.refs.find((id) => asset(p, id)?.kind === 'image')
  function seek(n: number) {
    const v = video.current
    if (v && v.readyState) {
      v.currentTime = Math.max(0, Math.min(n, v.duration))
      setTime(v.currentTime)
    }
  }
  function songSync() {
    const el = music.current,
      v = video.current
    if (!el || !el.duration || !v || v.seeking || v.readyState < 3) return
    const at = start + Math.max(0, v.currentTime - s.trimIn)
    layers.sync(at, !v.paused)
    if (p.mv && at >= el.duration) {
      el.pause()
      return
    }
    const wanted = p.mv ? at : at % el.duration
    const delta = Math.abs(el.currentTime - wanted)
    if (p.mv ? delta > 0.08 : Math.min(delta, el.duration - delta) > 0.16) el.currentTime = wanted
    if (!v.paused && el.paused) el.play().catch(() => {})
  }
  function pauseMusic() {
    music.current?.pause()
    layers.pause()
  }
  function stop() {
    play(false)
    pauseMusic()
  }
  function resume(v: HTMLVideoElement) {
    routeAudio(v, standby.current, music.current, ...layers.all())
    v.play().catch((error) => {
      if (video.current !== v || error.name === 'AbortError') return
      stop()
      notify('无法播放，请检查浏览器解码支持')
    })
  }
  function toggle() {
    const v = video.current
    if (!v) return
    if (!v.paused) {
      v.pause()
      return
    }
    if (v.currentTime < s.trimIn - 0.001 || v.currentTime >= s.trimOut - 0.012) seek(s.trimIn)
    resume(v)
  }
  function jump(i: number, keep = false, at?: number) {
    const dest = p.shots[i]
    if (!dest) return
    if (i === index) {
      seek(at ?? s.trimIn)
      return
    }
    pending.current = { id: dest.id, take: dest.take, at: at ?? dest.trimIn, resume: keep }
    video.current?.pause()
    if (!keep) stop()
    select(dest.id)
  }
  function next() {
    const v = video.current
    if (!v || pending.current || panel) return
    if (upcoming?.take) jump(index + 1, true)
    else {
      v.pause()
      seek(s.trimOut)
      stop()
    }
  }
  function setAt(n: number) {
    let offset = 0
    for (const [i, item] of p.shots.entries()) {
      if (offset + lengthOf(item) > n || i === p.shots.length - 1) {
        jump(i, running, item.trimIn + n - offset)
        return
      }
      offset += lengthOf(item)
    }
  }
  function drop(e: DragEvent, to: Shot) {
    e.preventDefault()
    const from = p.shots.findIndex((s) => s.id === e.dataTransfer.getData('text/plain'))
    if (from < 0 || p.shots[from] === to) return
    const order = p.shots.map((s) => s.id)
    order.splice(p.shots.indexOf(to), 0, order.splice(from, 1)[0])
    act('arrange_shots', { project: p.id, order })
  }
  const drag = (item: Shot) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => e.dataTransfer.setData('text/plain', item.id),
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => drop(e, item),
  })
  useLayoutEffect(() => {
    const v = video.current
    if (v) v.volume = Math.min(1, s.volume * sourceLevel(p, s))
    if (music.current) music.current.volume = Math.min(p.musicGain, 1)
    if (v && !v.paused) routeAudio(v, standby.current, music.current, ...layers.all())
  }, [s.id, s.take, s.volume, p.musicGain, p.music, p.mv])
  useLayoutEffect(() => {
    const v = standby.current
    if (!v) return
    v.pause()
    return cue(v, upcoming.trimIn)
  }, [upcoming?.id, upcoming?.take, upcoming?.trimIn, s.take])
  useLayoutEffect(() => {
    const v = video.current
    const to = pending.current
    pending.current = null
    const move = to?.id === s.id && to.take === s.take ? to : null
    const at = move?.at ?? s.trimIn
    setTime(at)
    if (!v) return stop()
    const cleanup = cue(v, at)
    if (move?.resume && !panel) {
      if (v.readyState < 3 || v.seeking) pauseMusic()
      resume(v)
    } else stop()
    return () => {
      cleanup()
      v.pause()
    }
  }, [s.id, s.take])
  useEffect(() => {
    focus.current?.scrollIntoView({ block: 'nearest' })
  }, [s.id])
  useEffect(() => {
    if (panel) {
      video.current?.pause()
      pauseMusic()
    }
  }, [panel])
  useEffect(() => {
    function press(e: KeyboardEvent) {
      if (
        panel ||
        (e.target as HTMLElement).closest('dialog,[role=dialog]') ||
        /INPUT|TEXTAREA|SELECT|BUTTON/.test((e.target as HTMLElement).tagName)
      )
        return
      if (e.code === 'Space') {
        e.preventDefault()
        toggle()
      }
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault()
        seek((video.current?.currentTime || 0) + (e.code === 'ArrowLeft' ? -1 : 1) / 24)
      }
    }
    window.addEventListener('keydown', press)
    let raf = 0
    function loop() {
      const v = video.current
      if (v && !v.paused) {
        setTime(v.currentTime)
        if (v.currentTime >= s.trimOut - 0.008) next()
        else songSync()
      }
      raf = requestAnimationFrame(loop)
    }
    if (running) loop()
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', press)
    }
  }, [
    s.id,
    s.take,
    s.trimIn,
    s.trimOut,
    start,
    running,
    panel,
    p.music,
    p.mv,
    muted,
    index,
    upcoming?.id,
    upcoming?.take,
    upcoming?.trimIn,
  ])
  const activePlayer: ComponentProps<'video'> = {
    ref: video,
    muted,
    onClick: toggle,
    onPlay: () => play(true),
    onPlaying: songSync,
    onWaiting: pauseMusic,
    onPause: ({ currentTarget: v }) => {
      if (!pending.current && v.paused && !v.ended) stop()
    },
    onEnded: next,
    onSeeked: ({ currentTarget: v }) => {
      setTime(v.currentTime)
      songSync()
    },
    onError: () => {
      stop()
      notify('当前浏览器无法解码该素材')
    },
  }
  const preloader = { ref: standby, muted: true, 'aria-hidden': true }
  const step = total / zoom < 18 ? 1 : total / zoom < 60 ? 5 : 10
  return (
    <div className="workspace">
      <aside className="rail">
        <header>
          <h2>
            镜头列表 <small>{p.shots.length}</small>
          </h2>
          <Add />
        </header>
        <div className="filters">
          {['全部', '待处理', '已通过'].map((v) => (
            <button key={v} className={filter === v ? 'active' : ''} onClick={() => setFilter(v)}>
              {v}
            </button>
          ))}
        </div>
        <div className="scroll shotlist">
          {shots.map((item) => {
            const thumb = item.take || item.takes[0] || item.images[0] || item.motion?.first,
              active = item === s
            return (
              <button
                {...drag(item)}
                ref={active ? focus : null}
                key={item.id}
                className={'shot ' + (active ? 'chosen' : '')}
                onClick={(e) => {
                  jump(p.shots.indexOf(item))
                  e.currentTarget.blur()
                }}
              >
                <div className="thumb">
                  {thumb ? <img draggable="false" src={media(p, thumb, true)} /> : <Image />}
                  <b>{pad(p.shots.indexOf(item) + 1)}</b>
                </div>
                <div className="meta">
                  <strong className="ell">{item.title}</strong>
                  <span>
                    <i className={'dot ' + item.review} />
                    {item.take
                      ? takeLabel(item, item.take)
                      : item.takes.length
                        ? item.takes.length + ' 条待选'
                        : '待生成'}
                    <small>{duration(item).toFixed(1)}s</small>
                  </span>
                </div>
                <GripVertical className="grip" />
              </button>
            )
          })}
          {!shots.length && <Empty>没有符合条件的镜头</Empty>}
        </div>
      </aside>
      <section className="viewer">
        <header>
          <div className="row">
            <MonitorPlay />
            <strong>预览</strong>
            <small>/</small>
            <span className="ell">
              {pad(index + 1)}　{s.title}
            </span>
          </div>
          <span className="pill">{a ? a.width + ' × ' + a.height : p.ratio}　·　24 fps</span>
        </header>
        <div
          className="stage"
          ref={stage}
          onDoubleClick={() =>
            document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen()
          }
        >
          {(a || still) && (
            <div
              className="ambient"
              style={{ backgroundImage: 'url(' + media(p, a?.id || still!, true) + ')' }}
            />
          )}
          {a ? (
            [s, upcoming].map(
              (clip) =>
                clip?.take && (
                  <video
                    key={clip.id + ':' + clip.take}
                    src={media(p, clip.take)}
                    playsInline
                    preload="auto"
                    {...(clip === s ? activePlayer : preloader)}
                  />
                ),
            )
          ) : still ? (
            <img src={media(p, still)} />
          ) : (
            <Empty>
              <Clapperboard />
              <h2>开始制作这个镜头</h2>
              <span>在右侧补充画面描述，或导入已有视频</span>
              <UploadButton shot={s.id} />
            </Empty>
          )}
          {song && <audio ref={music} loop={!p.mv} muted={muted} src={media(p, song.id)} />}
          {layers.nodes}
        </div>
        <div className="transport">
          <div className="tc">
            <b>{tc(clock)}</b>
            <span>/</span>
            {tc(total)}
          </div>
          <div className="row">
            <button
              className="icon"
              disabled={!index}
              data-hint="上一镜"
              aria-label="上一镜"
              onClick={() => jump(index - 1)}
            >
              <SkipBack />
            </button>
            <button
              className="play"
              disabled={!a}
              data-hint={running ? '暂停' : '播放'}
              aria-label={running ? '暂停' : '播放'}
              onClick={(e) => {
                toggle()
                e.currentTarget.blur()
              }}
            >
              {running ? <Pause /> : <Play />}
            </button>
            <button
              className="icon"
              disabled={index === p.shots.length - 1}
              data-hint="下一镜"
              aria-label="下一镜"
              onClick={() => jump(index + 1)}
            >
              <SkipForward />
            </button>
          </div>
          <div className="row">
            <button className="icon" data-hint="静音" aria-label="静音" onClick={() => mute(!muted)}>
              {muted ? <VolumeX /> : <Volume2 />}
            </button>
            <button
              className="icon"
              data-hint="全屏"
              aria-label="全屏"
              onClick={() => stage.current?.requestFullscreen()}
            >
              <Maximize />
            </button>
          </div>
        </div>
      </section>
      <Inspector key={s.id} video={video} seek={seek} />
      <section className="timeline">
        <header>
          <div className="row">
            <Film />
            <h2>时间线</h2>
            <small>{p.shots.length} 镜</small>
            <span className="divider" />
            <button className="link" onClick={openMusic}>
              <Music2 />
              {p.mv ? 'MV 音轨与分镜' : song ? '调整配乐' : '添加配乐'}
            </button>
          </div>
          <div className="row">
            <span className="tip">拖动镜头排序 · 点击刻度定位 · 空格播放</span>
            <button className="icon" onClick={() => setZoom(Math.max(1, zoom - 0.5))}>
              <Minus />
            </button>
            <input
              aria-label="时间线缩放"
              type="range"
              min={1}
              max={6}
              value={zoom}
              step=".5"
              onChange={(e) => setZoom(+e.target.value)}
            />
            <button className="icon" onClick={() => setZoom(Math.min(6, zoom + 0.5))}>
              <Plus />
            </button>
          </div>
        </header>
        <div className="tracks">
          <div className="labels">
            <span>
              <Eye />
              画面
            </span>
            <span>
              <AudioLines />
              配乐
            </span>
          </div>
          <div className="scroll">
            <div className="strips" style={{ width: zoom * 100 + '%' }}>
              <div
                className="ruler"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setAt((total * e.nativeEvent.offsetX) / e.currentTarget.clientWidth)
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 1)
                    setAt(
                      total * Math.min(1, Math.max(0, e.nativeEvent.offsetX / e.currentTarget.clientWidth)),
                    )
                }}
              >
                {Array.from({ length: Math.ceil(total / step) }, (_, i) => (
                  <span key={i} style={{ left: ((i * step) / total) * 100 + '%' }}>
                    {tc(i * step).slice(0, 5)}
                  </span>
                ))}
              </div>
              <div className="clips">
                {p.shots.map((item, i) => (
                  <button
                    key={item.id}
                    {...drag(item)}
                    className={item === s ? 'selected' : ''}
                    style={{
                      width: (lengthOf(item) / total) * 100 + '%',
                      backgroundImage: item.take ? 'url(' + media(p, item.take, true) + ')' : '',
                    }}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      jump(i, running, item.trimIn + (lengthOf(item) * (e.clientX - r.left)) / r.width)
                      e.currentTarget.blur()
                    }}
                  >
                    <b>{pad(i + 1)}</b>
                  </button>
                ))}
              </div>
              <button className={'bgm ' + (song ? 'has' : '')} onClick={openMusic}>
                {song ? (
                  <>
                    <Wave
                      file={media(p, song.id)}
                      audio={p.mv ? song : undefined}
                      horizon={p.mv ? total : undefined}
                    />
                    <span>
                      <Music2 />
                      {line?.text || song.name}　{Math.round(p.musicGain * 100)}%{' '}
                      {p.mv && ' · ' + p.mv.bpm + ' BPM · ' + (p.mv.tracks.length + 1) + ' 轨'}
                    </span>
                  </>
                ) : (
                  <>
                    <Plus />
                    添加背景音乐
                  </>
                )}
              </button>
              <div className="needle" style={{ left: (clock / total) * 100 + '%' }} />
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
