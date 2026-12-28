import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { tc, type Asset } from '../../studio/types'
import type { Lyric, MusicTimeline } from '../../studio/music'
import { audioLabels } from '../../studio/audio-route'
import { Badge, media, useStudio } from '../ui'
import { Wave } from '../Editor'
import { useLayers } from './MusicLayers'
import { seconds } from './format'

export function SongPlayer({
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
              : item.sound
                ? 'ChatGPT Sound · ' + audioLabels[item.sound.kind]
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
