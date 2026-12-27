import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock3,
  Disc3,
  ListMusic,
  Music2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  WandSparkles,
} from 'lucide-react'
import { asset, tc, type Asset, type Mode } from '../studio/types'
import {
  cutFrames,
  editMusic,
  planMusic,
  lyricStamp,
  writeLrc,
  type Lyric,
  type MusicTimeline,
  type MusicTrack,
} from '../studio/music'
import { Badge, Field, ReviewBar, UploadButton, media, useStudio } from './ui'
import { Wave } from './Editor'
import { useLayers } from './MusicLayers'
import './music.css'

type Status = Awaited<ReturnType<typeof import('../studio/ace').inspectAce>>
const seconds = (n: number) => n.toFixed(2) + ' s'
const percentage = (n: number) => Math.round(n * 100) + '%'
const base = (m: MusicTimeline) => {
  const { previous, ...settings } = m
  return settings
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <label className="row mv-level">
      <small>{label}</small>
      <input
        className="grow"
        aria-label={label}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(+e.target.value / 100)}
      />
      <output>{percentage(value)}</output>
    </label>
  )
}

// Drafts survive navigation inside the tab, never localStorage, user settings or another project.
type Session = {
  draft?: Draft
  form?: { name: string; caption: string; lyrics: string; duration: number; seed: string; tempo: string }
}
const sessions = new Map<string, Session>()
function projectSession(id: string) {
  const value = sessions.get(id) ?? {}
  sessions.delete(id)
  sessions.set(id, value)
  if (sessions.size > 8) sessions.delete(sessions.keys().next().value!)
  return value
}

function Compose({ ace, busy, session }: { ace?: Status; busy: boolean; session: Session }) {
  const { p, act, show } = useStudio()
  const [name, title] = useState(session.form?.name ?? '')
  const [caption, describe] = useState(session.form?.caption ?? ''),
    [lyrics, write] = useState(session.form?.lyrics ?? ''),
    [duration, length] = useState(session.form?.duration ?? 30)
  const [seed, random] = useState(session.form?.seed ?? ''),
    [tempo, bpm] = useState(session.form?.tempo ?? ''),
    [sending, send] = useState(false)
  useEffect(() => {
    session.form = { name, caption, lyrics, duration, seed, tempo }
  }, [session, name, caption, lyrics, duration, seed, tempo])
  const disabled =
    !ace ||
    ace.error ||
    (ace.service ? !ace.service.warming && (!ace.service.local || !ace.service.ready) : !ace.installed)
  return (
    <form
      className="mv-compose stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (sending || busy || disabled || !caption.trim()) return
        send(true)
        try {
          await act(
            'generate_music',
            {
              project: p.id,
              name: name.trim() || undefined,
              caption,
              lyrics,
              duration,
              seed: seed === '' ? undefined : +seed,
              bpm: tempo === '' ? undefined : +tempo,
            },
            '已加入本机队列，完成后在左侧试听候选',
          )
        } finally {
          send(false)
        }
      }}
    >
      <header>
        <h2>
          <WandSparkles /> 创作音乐
        </h2>
        <small>ACE Music V1 Flash</small>
      </header>
      <Field name="候选名称 · 可选">
        <input
          maxLength={80}
          value={name}
          onChange={(e) => title(e.target.value)}
          placeholder="例如，晨光 · 木琴版"
        />
      </Field>
      <Field name="音乐描述" hint="描述风格、乐器、节奏和人声。仅使用原创或已获授权的内容。">
        <textarea
          required
          rows={4}
          maxLength={1600}
          value={caption}
          onChange={(e) => describe(e.target.value)}
          placeholder="清晨的水面，竹木打击乐与柔和的电钢琴，轻盈而有推进感，纯器乐"
        />
      </Field>
      <Field name="原创歌词 · 可选" hint="留空生成器乐。段落标签会随候选保留，选为主音乐后可添加时间。">
        <textarea
          rows={7}
          maxLength={12000}
          value={lyrics}
          onChange={(e) => write(e.target.value)}
          placeholder={'[Verse]\n在这里写下主歌\n\n[Chorus]\n在这里写下副歌'}
        />
      </Field>
      <div className="mv-params">
        <Field name="目标秒数">
          <input
            required
            type="number"
            min={2}
            max={600}
            value={duration || ''}
            onChange={(e) => length(+e.target.value)}
          />
        </Field>
        <Field name="BPM">
          <input
            type="number"
            min={40}
            max={240}
            placeholder="自动"
            value={tempo}
            onChange={(e) => bpm(e.target.value)}
          />
        </Field>
        <Field name="随机种子">
          <input
            type="number"
            min={0}
            max={4294967295}
            placeholder="随机"
            value={seed}
            onChange={(e) => random(e.target.value)}
          />
        </Field>
      </div>
      <div className="row wrap">
        <small>与 H3 串行执行，首次加载可能需要几分钟。</small>
        <button className="primary" disabled={!!disabled || busy || sending || !caption.trim()}>
          <Music2 />
          {busy ? '音乐任务进行中' : '加入生成队列'}
        </button>
      </div>
      {disabled && ace && (
        <div className="notice">
          {ace.error ||
            (ace.service
              ? '当前服务不是可用的本地 Flash。'
              : '未找到 acemusic.exe。可指定安装路径，或先导入音乐。')}
          <button type="button" className="link" onClick={() => show('工作目录')}>
            工作目录设置
          </button>
        </div>
      )}
    </form>
  )
}

function Mixer({
  mv,
  gain,
  change,
  level,
}: {
  mv: MusicTimeline
  gain: number
  change: (v: Partial<MusicTimeline>) => void
  level: (n: number) => void
}) {
  const { p, inspect } = useStudio()
  const tracks = mv.tracks
  const duration = asset(p, p.music)?.duration || 1
  const available = p.assets.filter(
    (a) => a.kind === 'audio' && !a.archived && a.id !== p.music && !tracks.some((t) => t.asset === a.id),
  )
  const patch = (asset: string, fields: Partial<MusicTrack>) =>
    change({ tracks: tracks.map((t) => (t.asset === asset ? { ...t, ...fields } : t)) })
  return (
    <section className="stack mv-block">
      <header>
        <h3>
          <AudioLines /> 混音
        </h3>
        <small>{1 + tracks.length} 条独立音轨</small>
      </header>
      <div className="two">
        <Slider label="主音乐" value={gain} onChange={(n) => level(Math.max(0.01, n))} />
        <Slider label="镜头原声" value={mv.sourceGain} onChange={(n) => change({ sourceGain: n })} />
      </div>
      <small>镜头原声默认静音，已使用音乐引导的镜头始终静音。可到剪辑台试听完整混音。</small>
      {tracks.map((t, i) => {
        const a = asset(p, t.asset)
        const start = Math.max(0, Math.min(1, t.at / duration))
        const extent = Math.min(1 - start, (a?.duration || 0) / duration)
        return (
          <div key={t.asset} className="mv-track">
            <div className="row">
              <button className="link grow" onClick={() => inspect(t.asset)}>
                <span className="ell">{a?.name}</span>
              </button>
              {a && <Badge value={a.review} />}
              <label className="row">
                <input
                  type="checkbox"
                  checked={t.muted}
                  onChange={(e) => patch(t.asset, { muted: e.target.checked })}
                />
                静音
              </label>
              <button
                className="icon"
                aria-label={'移除音轨 ' + (i + 1)}
                onClick={() => change({ tracks: tracks.filter((x) => x !== t) })}
              >
                <Trash2 />
              </button>
            </div>
            <div className="mv-band">
              <span
                style={{ left: start * 100 + '%', width: extent * 100 + '%', opacity: t.muted ? 0.2 : 0.75 }}
              />
              <input
                type="range"
                min={0}
                max={Math.max(0, duration - 0.01)}
                step={0.01}
                aria-label={'拖动音轨 ' + (i + 1) + ' 入点'}
                value={t.at}
                onChange={(e) => patch(t.asset, { at: +e.target.value })}
              />
            </div>
            <div className="row">
              <label className="row">
                入点（秒）
                <input
                  aria-label={'音轨 ' + (i + 1) + ' 入点'}
                  type="number"
                  min={0}
                  step={0.01}
                  value={t.at}
                  onChange={(e) => patch(t.asset, { at: +e.target.value })}
                />
              </label>
              <small>
                {seconds(t.at)} – {seconds(Math.min(duration, t.at + (a?.duration || 0)))}
              </small>
              <Slider
                label={'轨 ' + (i + 1) + ' 音量'}
                value={t.gain}
                onChange={(n) => patch(t.asset, { gain: n })}
              />
            </div>
          </div>
        )
      })}
      <select
        aria-label="添加独立音轨"
        value=""
        disabled={!available.length || tracks.length >= 8}
        onChange={(e) =>
          change({ tracks: [...tracks, { asset: e.target.value, at: 0, gain: 0.3, muted: false }] })
        }
      >
        <option value="">
          {tracks.length >= 8
            ? '已添加 8 条音轨'
            : available.length
              ? '＋ 添加独立音轨'
              : '导入其他音频后可添加独立音轨'}
        </option>
        {available.map((a) => (
          <option value={a.id} key={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </section>
  )
}

function SongPlayer({
  item,
  mv,
  gain,
  time,
  position,
  lines = [],
}: {
  item: Asset
  mv?: MusicTimeline
  gain: number
  time: number
  position: (n: number) => void
  lines?: Lyric[]
}) {
  const { p, panel } = useStudio()
  const audio = useRef<HTMLAudioElement>(null)
  const layers = useLayers(p, mv?.tracks ?? [], false)
  const { duration } = item
  useEffect(() => {
    const el = audio.current!
    el.volume = gain
    if (panel) el.pause()
    let raf = 0,
      last = -1
    const tick = () => {
      cancelAnimationFrame(raf)
      if (el.paused) return
      if (!el.seeking) {
        if (Math.abs(el.currentTime - last) > 0.06) {
          position(el.currentTime)
          last = el.currentTime
        }
        layers.sync(el.currentTime, true, el)
      }
      raf = requestAnimationFrame(tick)
    }
    el.addEventListener('play', tick)
    tick()
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('play', tick)
    }
  }, [item.id, mv, gain, panel])
  function seek(at: number) {
    audio.current!.currentTime = at
    position(at)
  }
  useEffect(() => {
    const el = audio.current
    if (el && Math.abs(time - el.currentTime) > (el.paused ? 0.02 : 0.2))
      el.currentTime = Math.min(duration, Math.max(0, time))
  }, [time, duration])
  const step = mv && mv.bpm > 0 ? 60 / mv.bpm : 0
  const offset = mv?.offset ?? 0
  const width = offset < duration ? (step / (duration - offset)) * 100 : 0
  const line = lines.findLastIndex((l) => l.at <= time + 0.001)
  const current = lines[line]
  return (
    <section className="mv-player">
      <div className="row">
        <h2 className="ell">{item.name}</h2>
        <Badge value={item.review} />
      </div>
      <div
        className="mv-wave"
        role="slider"
        aria-label="音乐播放位置"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={time}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            seek(Math.max(0, Math.min(duration, time + (e.key === 'ArrowLeft' ? -1 : 1) * (step || 1))))
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          seek((duration * (e.clientX - r.left)) / r.width)
        }}
      >
        {mv && width > 0 && (
          <div
            className="mv-grid"
            style={{
              left: (offset / duration) * 100 + '%',
              backgroundSize: width * Math.max(1, Math.ceil(0.35 / width)) + '% 100%',
            }}
          />
        )}
        <Wave file={media(p, item.id)} audio={item} />
        {mv?.sections.map((mark, i) => (
          <span key={i} style={{ left: (mark.at / duration) * 100 + '%' }}>
            {mark.label}
          </span>
        ))}
        <i style={{ left: (time / duration) * 100 + '%' }} />
      </div>
      <div className="row">
        <small>
          {seconds(time)} / {seconds(duration)}
        </small>
        <small>
          {mv
            ? mv.bpm + ' BPM · 每 ' + mv.beats + ' 拍'
            : item.ace
              ? 'ACE Flash · ' + (item.ace.bpm ?? '—') + ' BPM'
              : '导入音频'}
        </small>
      </div>
      {lines.length > 0 && (
        <div className="row mv-current">
          <button
            className="icon"
            aria-label="上一行歌词"
            disabled={line <= 0}
            onClick={() => seek(lines[line - 1].at)}
          >
            <ChevronLeft />
          </button>
          <small>{current ? (current.timed ? '' : '估算 · ') + tc(current.at) : '前奏'}</small>
          <strong className="grow ell" title={current?.text}>
            {current?.text || '间奏'}
          </strong>
          <button
            className="icon"
            aria-label="下一行歌词"
            disabled={line >= lines.length - 1}
            onClick={() => seek(lines[line + 1].at)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <audio
        ref={audio}
        controls
        src={media(p, item.id)}
        preload="metadata"
        onPause={(e) => {
          layers.pause()
          position(e.currentTarget.currentTime)
        }}
        onSeeking={() => layers.pause()}
        onSeeked={(e) => position(e.currentTarget.currentTime)}
      />
      {layers.nodes}
    </section>
  )
}

function Timeline({
  mv,
  change,
  item,
  time,
  position,
}: {
  mv: MusicTimeline
  change: (v: Partial<MusicTimeline>) => void
  item: Asset
  time: number
  position: (n: number) => void
}) {
  const { p, read, notify, ask } = useStudio()
  const input = useRef<HTMLInputElement>(null)
  const importLyrics = async (file: File) => {
    try {
      if (file.size > 96000) throw Error('歌词文件过大，请选择 24,000 字以内的 UTF-8 文本')
      const lyrics = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      if (!lyrics.trim() || lyrics.length > 24000 || /[\u0000\uFFFD]/.test(lyrics))
        throw Error('请检查歌词长度和 UTF-8 编码')
      if (
        mv.lyrics.trim() &&
        !(await ask('替换当前歌词？', '文件将载入时间轴草稿，保存后才会写入项目。', '载入歌词'))
      )
        return
      change({ lyrics })
      notify('已载入歌词草稿，请试听打点并保存时间轴')
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const exportLyrics = () => {
    try {
      const content = writeLrc(mv.lyrics, item.duration)
      if (!content.trim()) throw Error('没有可导出的歌词行')
      const url = URL.createObjectURL(new Blob([content + '\n'], { type: 'text/plain;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download =
        (item.name
          .replace(/\.[^.]+$/, '')
          .replace(/[<>:"/\\|?*]/g, '-')
          .slice(0, 100) || 'lyrics') + '.lrc'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const [estimating, estimate] = useState(false)
  const [suggestion, suggest] = useState<{ bpm: number; offset: number }>()
  const at = +Math.min(time, item.duration - 0.001).toFixed(3)
  const add = () =>
    change({
      sections: [...mv.sections, { at, label: '乐段 ' + (mv.sections.length + 1) }].sort(
        (a, b) => a.at - b.at,
      ),
    })
  const patch = (i: number, key: 'at' | 'label' | 'english', value: string | number) =>
    change({ sections: mv.sections.map((s, k) => (k === i ? { ...s, [key]: value } : s)) })
  const stamp = () => {
    const field = document.getElementById('mv-lyrics') as HTMLTextAreaElement
    const index = mv.lyrics.lastIndexOf('\n', field.selectionStart - 1) + 1
    const after = mv.lyrics.slice(index).replace(/^\[\d+:\d+(?:\.\d+)?\]/, '')
    const label = lyricStamp(at)
    const pos = after.indexOf('\n')
    change({ lyrics: mv.lyrics.slice(0, index) + label + after })
    requestAnimationFrame(() => {
      field.focus()
      const caret = index + label.length + (pos < 0 ? after.length : pos + 1)
      field.setSelectionRange(caret, caret)
    })
  }
  return (
    <section className="mv-block stack">
      <header>
        <h3>
          <Clock3 /> 节拍与歌词
        </h3>
        <button
          disabled={estimating}
          onClick={async () => {
            estimate(true)
            try {
              const result = await read('inspect_music', { project: p.id, asset: item.id })
              if (result?.estimate) suggest(result.estimate)
              else if (result) notify('节拍不够明显，请手动设置 BPM 和第一拍')
            } finally {
              estimate(false)
            }
          }}
        >
          {estimating ? '分析中…' : '估算节拍'}
        </button>
      </header>
      {suggestion && (
        <div className="notice row wrap">
          <span>
            估算 {suggestion.bpm} BPM · 首拍 {seconds(suggestion.offset)}，请试听核对
          </span>
          <button
            onClick={() => {
              change({ bpm: suggestion.bpm, offset: suggestion.offset })
              suggest(undefined)
            }}
          >
            采用估算
          </button>
        </div>
      )}
      <div className="mv-params">
        <Field name="速度 BPM">
          <input
            type="number"
            value={mv.bpm || ''}
            min={40}
            max={240}
            step={0.1}
            onChange={(e) => change({ bpm: +e.target.value })}
          />
        </Field>
        <Field name="第一拍（秒）">
          <input
            type="number"
            min={0}
            max={60}
            step={0.01}
            value={mv.offset}
            onChange={(e) => change({ offset: +e.target.value })}
          />
        </Field>
        <Field name="每镜拍数">
          <input
            type="number"
            min={1}
            max={64}
            disabled={mv.split !== 'beats'}
            value={mv.beats || ''}
            onChange={(e) => change({ beats: +e.target.value })}
          />
        </Field>
      </div>
      <div className="row wrap">
        <label htmlFor="mv-lyrics">歌词文本或 LRC</label>
        <button className="link" onClick={stamp}>
          给光标所在行标记 {seconds(at)}
        </button>
      </div>
      <textarea
        id="mv-lyrics"
        rows={5}
        maxLength={24000}
        value={mv.lyrics}
        placeholder={'[Verse]\n[00:00.00]第一句\n[00:04.50]下一句'}
        onChange={(e) => change({ lyrics: e.target.value })}
      />
      <div className="row wrap">
        <input
          ref={input}
          type="file"
          hidden
          accept=".lrc,.txt,text/plain"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) void importLyrics(file)
          }}
        />
        <div className="row">
          <button onClick={() => input.current?.click()}>导入 LRC / TXT</button>
          <button onClick={exportLyrics} disabled={!mv.lyrics.trim()}>
            导出 LRC
          </button>
        </div>
        <small>未打点的歌词按区间估排，导出含估排时间。</small>
      </div>
      <small>支持 UTF-8 文本和 [Verse]、[Chorus] 段落标签。可在试听时逐行打点。</small>
      <header>
        <h3>音乐结构</h3>
        <button
          onClick={add}
          disabled={
            mv.sections.length >= 300 ||
            mv.sections.some((s) => Math.round(s.at * 24) === Math.round(at * 24))
          }
        >
          <Plus />在 {seconds(at)} 分段
        </button>
      </header>
      {mv.sections.map((s, i) => (
        <div key={i} className="mv-mark">
          <button className="link" onClick={() => position(s.at)}>
            {tc(s.at)}
          </button>
          <input
            type="number"
            min={0}
            step={0.01}
            aria-label={'第 ' + (i + 1) + ' 段起点'}
            value={s.at}
            onChange={(e) => patch(i, 'at', +e.target.value)}
          />
          <input
            aria-label={'第 ' + (i + 1) + ' 段名称'}
            maxLength={60}
            placeholder="主歌 / 副歌"
            value={s.label}
            onChange={(e) => patch(i, 'label', e.target.value)}
          />
          <button
            className="icon"
            aria-label={'移除第 ' + (i + 1) + ' 段'}
            onClick={() => change({ sections: mv.sections.filter((x) => x !== s) })}
          >
            <Trash2 />
          </button>
          <input
            aria-label={'第 ' + (i + 1) + ' 段画面'}
            placeholder="本段英文画面描述，可选"
            maxLength={1000}
            value={s.english ?? ''}
            onChange={(e) => patch(i, 'english', e.target.value)}
          />
        </div>
      ))}
    </section>
  )
}

const ShotPlan = memo(function ShotPlan({
  mv,
  change,
  dirty,
  plan,
  error,
  seek,
}: {
  mv: MusicTimeline
  change: (v: Partial<MusicTimeline>) => void
  dirty: boolean
  plan?: ReturnType<typeof planMusic>
  error?: string
  seek: (n: number) => void
}) {
  const { p, act, go, select } = useStudio()
  const [mode, set] = useState<Mode>('text'),
    [image, pick] = useState(''),
    [working, start] = useState(false)
  const approved = asset(p, p.music)?.review === 'approved'
  let frame = 0
  const starts = p.shots.map((s) => {
    const start = frame
    frame += cutFrames(s)
    return start
  })
  return (
    <>
      <div className="stack scroll grow">
        <header>
          <h3>
            <Clapperboard /> 分镜预览
          </h3>
          <small>24 fps</small>
        </header>
        <Field name="按什么切镜">
          <select
            value={mv.split}
            onChange={(e) => change({ split: e.target.value as MusicTimeline['split'] })}
          >
            <option value="beats">节拍与段落</option>
            <option value="lyrics">歌词行与段落</option>
            <option value="sections">音乐结构</option>
          </select>
        </Field>
        <Field
          name="全片英文画面描述"
          hint="留空按歌词和创意匹配本地场景，未匹配时用纸船示范。段落画面优先。"
        >
          <textarea
            value={mv.visual}
            maxLength={1000}
            rows={3}
            onChange={(e) => change({ visual: e.target.value })}
            placeholder="A white paper boat drifts along a winding stream at sunrise."
          />
        </Field>
        <Field name="镜头起始模式">
          <select value={mode} onChange={(e) => set(e.target.value as Mode)}>
            <option value="text">文生 · FL2VA</option>
            <option value="frames">首帧 · FL2VA</option>
            <option value="reference">多参考 · Ref2VA</option>
          </select>
        </Field>
        {mode !== 'text' && (
          <Field name="起始图片 · 生成分镜后可逐镜改">
            <select value={image} onChange={(e) => pick(e.target.value)}>
              <option value="">从本项目选择图片</option>
              {p.assets
                .filter((a) => a.kind === 'image' && !a.archived && a.review !== 'changes')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <label className="row left">
          <input type="checkbox" checked={mv.guide} onChange={(e) => change({ guide: e.target.checked })} />
          将主音乐切片送入 H3
        </label>
        <small>可选。仅常规单采，不适用于对白、潜变量续拍、重绘和桥接。不保证演唱口型同步。</small>
        {error ? (
          <div className="notice error">{error}</div>
        ) : (
          plan && (
            <>
              <div className="line" />
              <div className="row">
                <strong>待追加 {plan.shots.length} 镜</strong>
                <small>已编排 {seconds(plan.start / 24)}</small>
              </div>
              {!plan.shots.length && (
                <p className="notice">
                  {plan.start > plan.end
                    ? '已有画面长于主音乐，请缩短剪辑或使用空白 MV 项目。'
                    : '画面已覆盖整首歌曲。可在分镜中编辑镜头。'}
                </p>
              )}
              {plan.shots.map((s, i) => (
                <button
                  className="mv-shot"
                  key={s.start}
                  title={s.english}
                  onClick={() => seek(s.start / 24)}
                >
                  <span>
                    {String(i + 1 + p.shots.length).padStart(2, '0')}　{tc(s.start / 24)} – {tc(s.end / 24)}
                  </span>
                  <strong>{s.title}</strong>
                  <small>{s.description.split('。歌词')[0]}</small>
                </button>
              ))}
              {p.shots.map((s, i) => (
                <button
                  className="mv-shot existing"
                  key={s.id}
                  onClick={() => {
                    select(s.id)
                    go('分镜')
                  }}
                >
                  <span>
                    已有 {String(i + 1).padStart(2, '0')}　{tc(starts[i] / 24)}
                    {s.mv ? ' · ' + s.mv.section : ''}
                  </span>
                  <strong>{s.title}</strong>
                </button>
              ))}
            </>
          )
        )}
      </div>
      <footer className="stack">
        {!approved ? (
          <small>主音乐需先通过人工审核。</small>
        ) : (
          dirty && <small>请先保存时间轴，再写入分镜。</small>
        )}
        <button
          className="primary"
          disabled={!approved || working || dirty || !plan?.shots.length || (mode !== 'text' && !image)}
          onClick={async () => {
            start(true)
            try {
              const result = await act(
                'create_mv_shots',
                { project: p.id, mode, image: mode === 'text' ? undefined : image },
                '已追加分镜，尚未开始拍摄',
              )
              if (result) {
                select(result.shots[0])
                go('分镜')
              }
            } finally {
              start(false)
            }
          }}
        >
          追加 {plan?.shots.length ?? 0} 镜 <ChevronRight />
        </button>
      </footer>
    </>
  )
})

type Draft = { mv: MusicTimeline; gain: number; saved: string }
export function MusicDesk() {
  const { p, act, read, state, show, go, ask } = useStudio()
  const candidates = p.assets.filter((a) => a.kind === 'audio' && !a.archived)
  const latest = state.jobs.find((j) => j.project === p.id && j.action === 'music')
  const busy = !!latest && ['running', 'queued'].includes(latest.state)
  const [choice, choose] = useState(p.mv ? p.music : (candidates[0]?.id ?? ''))
  const [time, position] = useState(0)
  const [ace, status] = useState<Status>()
  const [session] = useState(() => projectSession(p.id))
  const [version, compose] = useState(0)
  const [draft, setDraft] = useState<Draft | undefined>(session.draft)
  const set = useCallback(
    (v: Draft | undefined) => {
      session.draft = v
      setDraft(v)
    },
    [session],
  )
  const [saving, save] = useState(false)
  const item = candidates.find((a) => a.id === choice)
  const main = !!(p.mv && item && p.music === item.id)
  const mv = draft?.mv ?? p.mv
  const gain = draft?.gain ?? p.musicGain
  const snapshot = JSON.stringify([p.mv, p.music, p.musicGain])
  const conflict = draft && draft.saved !== snapshot
  const update = useCallback(
    (v: Partial<MusicTimeline>, next = gain) => {
      if (!mv) return
      set({ mv: { ...mv, ...v }, gain: next, saved: draft?.saved ?? snapshot })
    },
    [mv, gain, draft, snapshot, set],
  )
  const preview = useMemo(() => {
    if (!main || !mv) return {}
    try {
      const v = { ...p }
      editMusic(v, { ...base(mv), gain })
      try {
        return { plan: planMusic(v) }
      } catch (e) {
        return { error: (e as Error).message }
      }
    } catch (e) {
      return { error: (e as Error).message, invalid: true }
    }
  }, [p, mv, main, gain])
  async function inspect() {
    const result = await read('inspect_music', { project: p.id })
    if (result) status(result.ace)
  }
  useEffect(() => {
    void inspect()
  }, [p.id, latest?.state, state.config.ace])
  const goTo = (id: string) => {
    choose(id)
    position(0)
  }
  const variation = async () => {
    const song = item?.ace
    if (!song) return
    if (
      (session.form?.caption || session.form?.name || session.form?.lyrics) &&
      !(await ask(
        '载入这份创作记录？',
        '将替换当前的创作表单并留空种子。主音乐、时间轴和已有候选都会保留。',
        '载入记录',
      ))
    )
      return
    session.form = {
      name: song.name ?? '',
      caption: song.caption,
      lyrics: song.lyrics,
      duration: song.duration,
      seed: '',
      tempo: song.bpm ? String(Math.round(song.bpm)) : '',
    }
    compose((v) => v + 1)
    goTo('')
  }
  const service = ace?.service
  const detail = ace?.error
    ? '状态异常'
    : service?.busy
      ? '生成中'
      : service?.warming
        ? '预热中'
        : service?.local
          ? service.ready
            ? '本机已就绪'
            : '本机服务未就绪'
          : service
            ? '非本地 Flash'
            : ace?.installed
              ? '本机可用 · 未加载'
              : ace
                ? '未检测到 CLI'
                : '检查中…'
  const title = item ? (main ? '主音乐与时间轴' : '试听候选') : '创作音乐'
  return (
    <div className="flow mv">
      <aside className="mv-rail">
        <header>
          <h3>
            <ListMusic /> 项目音频
          </h3>
          <small>{candidates.length}</small>
        </header>
        <div className="mv-actions">
          <button className={!item ? 'primary' : ''} onClick={() => goTo('')}>
            <Plus />
            创作
          </button>
          <UploadButton audio onDone={(a) => goTo(a.id)} label="导入音乐" />
        </div>
        {latest && (
          <button
            className="mv-job"
            onClick={() =>
              latest.state === 'done' && candidates.some((a) => a.id === latest.result)
                ? goTo(latest.result!)
                : show('任务队列')
            }
          >
            <span>
              {busy
                ? 'ACE · ' + percentage(latest.progress)
                : latest.state === 'done'
                  ? '试听最新候选'
                  : '查看音乐任务'}
            </span>
            <small>{latest.message}</small>
            {busy && <progress max={1} value={latest.progress} />}
          </button>
        )}
        <div className="scroll grow mv-list">
          {!candidates.length && <small>导入自己的音乐，或用本机 ACE 创作。音频将保存到项目素材库。</small>}
          {candidates.map((a) => (
            <button
              className={'mv-entry ' + (choice === a.id ? 'picked' : '')}
              key={a.id}
              onClick={() => goTo(a.id)}
            >
              <Disc3 />
              <span className="grow">
                <strong className="ell">{a.name}</strong>
                <small>
                  {p.mv && a.id === p.music ? '主音乐 · ' : a.ace ? 'ACE · ' : ''}
                  {seconds(a.duration)}
                </small>
              </span>
              {a.review === 'approved' && <Check />}
            </button>
          ))}
        </div>
        <div className="mv-aside stack">
          <div className="row">
            <span>ACE Music Flash</span>
            <button className="icon" aria-label="刷新 ACE 状态" onClick={inspect}>
              <RefreshCw />
            </button>
          </div>
          <small>{detail}</small>
          {service && !service.managed && <small>外部服务由你管理。拍摄前请在 ACE 停止推理服务。</small>}
          {p.mv && !main && (
            <button onClick={() => goTo(p.music)}>{draft ? '返回未保存时间轴' : '返回主音乐'}</button>
          )}
          <button className="link" onClick={() => show('工作目录')}>
            设置 CLI 路径
          </button>
        </div>
      </aside>
      <main className="work-area">
        <header className="mv-head">
          <h3>{title}</h3>
          {main && (
            <div className="row">
              {draft && (
                <button className="link" onClick={() => set(undefined)}>
                  撤销修改
                </button>
              )}
              <button
                className="primary"
                disabled={!draft || !!conflict || saving || !!preview.invalid}
                onClick={async () => {
                  if (!mv) return
                  save(true)
                  try {
                    if (await act('edit_music', { project: p.id, ...base(mv), gain }, '已保存音乐时间轴'))
                      set(undefined)
                  } finally {
                    save(false)
                  }
                }}
              >
                <Save />
                {draft ? '保存时间轴' : '已保存'}
              </button>
            </div>
          )}
          {item && !main && (
            <button
              className="primary"
              onClick={async () => {
                if (
                  (p.mv || p.music || draft) &&
                  !(await ask(
                    '更换主音乐？',
                    '将重置歌词、节拍和分轨设置，保留已有素材、分镜与剪点。',
                    '更换主音乐',
                  ))
                )
                  return
                if (await act('edit_music', { project: p.id, master: item.id }, '已设为主音乐，请试听并确认'))
                  set(undefined)
              }}
            >
              <Music2 />
              设为主音乐
            </button>
          )}
        </header>
        <div className="scroll grow mv-body">
          {conflict && (
            <p className="notice error">主音乐设置已更新。请先保留草稿内容，再撤销修改以读取新版本。</p>
          )}
          <div hidden={!!item}>
            <Compose key={version} ace={ace} busy={busy} session={session} />
          </div>
          {item && (
            <div className="stack">
              <SongPlayer
                key={item.id}
                item={item}
                mv={main ? mv : undefined}
                gain={main ? gain : 1}
                time={time}
                position={position}
                lines={preview.plan?.lines}
              />
              {item.ace && (
                <details className="mv-info">
                  <summary>
                    创作记录 · {item.ace.bpm ?? '—'} BPM · 种子 {item.ace.seed ?? '随机'}
                  </summary>
                  <p>{item.ace.caption}</p>
                  <p>{item.ace.lyrics}</p>
                  <button className="link" onClick={variation}>
                    载入描述和歌词，再创一版
                  </button>
                </details>
              )}
              <ReviewBar media={item} key={item.id} />
              {main && mv && (
                <>
                  <Timeline
                    key={item.id}
                    mv={mv}
                    change={update}
                    item={item}
                    time={time}
                    position={position}
                  />
                  <Mixer mv={mv} change={update} gain={gain} level={(n) => update({}, n)} />
                  <button
                    className="link"
                    onClick={async () => {
                      if (
                        await ask(
                          '退出 MV 混音？',
                          '恢复启用 MV 前的配乐。当前歌词、结构和分轨设置将清除，素材和镜头仍保留。',
                          '恢复原配乐',
                          true,
                        )
                      ) {
                        if (await act('leave_mv', { project: p.id }, '已恢复原配乐')) set(undefined)
                      }
                    }}
                  >
                    退出 MV 混音并恢复原配乐
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </main>
      <aside className="flow-detail">
        {main && mv ? (
          <ShotPlan
            mv={mv}
            change={update}
            dirty={!!draft}
            plan={preview.plan}
            error={preview.error}
            seek={position}
          />
        ) : (
          <div className="scroll stack mv-steps">
            <h3>
              <Clapperboard /> 从歌曲到 MV
            </h3>
            <strong>01　选定主音乐</strong>
            <p>先试听候选，再设为主音乐并审核通过。支持 WAV、FLAC、MP3、M4A、OGG 和 Opus。</p>
            <strong>02　安排切点</strong>
            <p>
              用歌词、节拍或结构分段，预览将追加的分镜。已有 {p.shots.length} 镜会保留，完整编排可从空白 MV
              项目开始。
            </p>
            <strong>03　拍摄与剪辑</strong>
            <p>逐镜编辑画面，绑定首帧或多参考。导出使用连续主音乐，镜头原声默认静音。</p>
            {p.shots.length > 0 && <button onClick={() => show('新建项目')}>新建空白 MV 项目</button>}
            {p.mv && <button onClick={() => go('剪辑')}>前往剪辑台</button>}
          </div>
        )}
      </aside>
    </div>
  )
}
