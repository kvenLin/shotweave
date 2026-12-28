import { AudioLines, Trash2 } from 'lucide-react'
import { asset } from '../../studio/types'
import type { MusicTimeline, MusicTrack } from '../../studio/music'
import { Badge, useStudio } from '../ui'
import { percentage, seconds } from './format'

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

export function Mixer({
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
