import { useEffect, useRef, useState } from 'react'
import { Columns2, Play, Pause, StepBack, StepForward, Trash2 } from 'lucide-react'
import { asset, type Asset } from '../studio/types'
import { upscalers } from '../studio/quality'
import { samplingLabel } from '../studio/video'
import { comparePerformance } from '../studio/inference'
import { media, useStudio } from './ui'
import { takeLabel, useTakeRemoval } from './TakeManager'
import { Overlay } from './Overlay'

function parameters(a: Asset) {
  const g = a.generation
  if (a.enhancement) return upscalers[a.enhancement.upscaler]
  if (!g) return a.width + ' × ' + a.height + ' · ' + a.duration.toFixed(2) + ' 秒'
  return [
    g.model,
    g.engineVersion && 'Tela ' + g.engineVersion + ' ' + (g.build ?? ''),
    'Spectral ' + (g.inference?.spectral ?? 'off'),
    g.inference?.prefixNoise && '前缀噪声 ' + g.inference.prefixNoise,
    g.latent && g.latent.segments + ' 段潜变量',
    g.size,
    g.sampling?.sampler.toUpperCase(),
    samplingLabel(g) + (g.split ? ' · 起始 ' + g.split.firstSize : ' ' + g.steps + ' 步'),
    g.sampling && g.sampling.decoder + ' 解码',
    '种子 ' + g.seed,
    g.framePlan?.csv && '固定 ' + g.framePlan.csv,
    g.framePlan?.control?.kind,
    g.peakGiB && g.peakGiB + ' GiB',
    g.elapsedSeconds && g.elapsedSeconds + ' 秒',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function Compare({ pause }: { pause: () => void }) {
  const { p, s, notify } = useStudio()
  const [pair, choose] = useState<string[]>([])
  const [frame, setFrame] = useState(0)
  const [playing, play] = useState(false)
  const [blind, conceal] = useState(false)
  const [sound, hear] = useState(0)
  const [speed, rate] = useState(1)
  const video = useRef<(HTMLVideoElement | null)[]>([])
  const items = s.takes.map((id) => asset(p, id)).filter((a): a is Asset => !!a && !a.archived)
  const pairItems = pair.map((id) => items.find((a) => a.id === id))
  const comparison = comparePerformance(pairItems[0]?.generation, pairItems[1]?.generation)
  const remove = useTakeRemoval(() => reset([]))
  const last = Math.max(0, Math.round(24 * Math.min(...pairItems.map((a) => a?.duration ?? 0))) - 1)
  function stop() {
    video.current.forEach((v) => v?.pause())
    play(false)
  }
  function jump(to: number) {
    stop()
    const next = Math.max(0, Math.min(last, to))
    video.current.forEach((v) => {
      if (v) v.currentTime = next / 24
    })
    setFrame(next)
  }
  function reset(ids: string[]) {
    stop()
    setFrame(0)
    video.current.forEach((v) => {
      if (v) v.currentTime = 0
    })
    choose(ids)
  }
  async function start() {
    if (frame >= last) jump(0)
    try {
      const clips = video.current.filter((v): v is HTMLVideoElement => !!v)
      clips.forEach((v) => {
        v.playbackRate = speed
      })
      await Promise.all(clips.map((v) => v.play()))
      play(true)
    } catch {
      stop()
      notify('无法同步播放，请检查两条候选是否可用')
    }
  }
  useEffect(() => {
    if (!playing) return
    let timer = 0
    function sync() {
      const [a, b] = video.current
      if (!a || !b) return
      const at = Math.floor(a.currentTime * 24)
      if (at >= last || a.ended || b.ended) {
        jump(last)
        return
      }
      if (!b.seeking && Math.abs(b.currentTime - a.currentTime) > 0.055) b.currentTime = a.currentTime
      setFrame(at)
      timer = requestAnimationFrame(sync)
    }
    timer = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(timer)
  }, [playing, last])
  if (items.length < 2) return null
  return (
    <>
      <button
        className="link"
        onClick={() => {
          pause()
          const first = items.find((a) => a.id === s.take) ?? items[1]
          reset([first.id, items.find((a) => a.id !== first.id)!.id])
        }}
      >
        <Columns2 />
        同帧对比
      </button>
      {pair.length === 2 && pairItems.every(Boolean) && (
        <Overlay wide title="同帧对比" onClose={() => reset([])}>
          <div className="compare-takes">
            <div className="row">
              <small className="grow">
                从原片首帧同步，按 24 fps 查看两片共有时段。对比不改变剪辑和审核。
              </small>
              <button
                onClick={() => {
                  if (!blind && Math.random() < 0.5) reset([...pair].reverse())
                  conceal(!blind)
                }}
              >
                {blind ? '揭晓参数' : '隐藏参数盲看'}
              </button>
            </div>
            {!blind && (
              <div className="perf-strip">
                {comparison.A && comparison.B && (
                  <>
                    <strong>{comparison.changes?.join(' / ') || '同参数复测'}</strong>
                    {[comparison.A, comparison.B].map((t, i) => (
                      <span key={i}>
                        {i ? 'B' : 'A'} · 引擎 {(t.totalMs / 1000).toFixed(2)} s{' '}
                        {t.gpuMiB ? ' · 整卡 ' + (t.gpuMiB / 1024).toFixed(1) + ' GiB' : ''}
                      </span>
                    ))}
                  </>
                )}
                {comparison.timeChangePercent !== undefined && (
                  <b className="mint">
                    B 耗时 {comparison.timeChangePercent > 0 ? '+' : ''}
                    {comparison.timeChangePercent}%
                  </b>
                )}
                <small>
                  {comparison.reason ?? '同输入单次实测，含拼接、解码，不含排队和审片。整卡显存为采样峰值。'}
                </small>
              </div>
            )}
            <div className="compare-grid">
              {pairItems.map((a, i) => {
                const label = i ? 'B' : 'A'
                const advice = s.takeReviews?.[a!.id]?.recommendation
                return (
                  <div key={i}>
                    <div className="row">
                      <strong>{label}</strong>
                      {!blind && (
                        <select
                          aria-label={label + ' 片'}
                          value={a!.id}
                          onChange={(e) => reset(pair.map((v, j) => (i === j ? e.target.value : v)))}
                        >
                          {items.map((t) => (
                            <option key={t.id} value={t.id} disabled={pair[1 - i] === t.id}>
                              {takeLabel(s, t.id)}
                              {t.id === s.take ? ' · 当前选片' : ''}
                              {t.generation && ' · ' + samplingLabel(t.generation)}
                              {' · '}
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <button className={sound === i ? 'on' : ''} onClick={() => hear(sound === i ? -1 : i)}>
                        {sound === i ? '正在听 ' + label : '听 ' + label}
                      </button>
                      {!blind && (
                        <button
                          className="icon take-delete"
                          aria-label={'删除 ' + label + ' 片'}
                          data-hint={'删除 ' + takeLabel(s, a!.id)}
                          onClick={() => {
                            stop()
                            remove.request([a!.id])
                          }}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </div>
                    <video
                      key={a!.id}
                      ref={(v) => {
                        video.current[i] = v
                      }}
                      src={media(p, a!.id)}
                      muted={i !== sound}
                      playsInline
                      preload="auto"
                      onEnded={stop}
                    />
                    {!blind && (
                      <small>
                        {parameters(a!)}
                        {advice
                          ? ' · 导演建议' +
                            { use: '采用', trim: '裁剪', retake: '重拍', check: '复核' }[advice]
                          : ''}
                      </small>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="row">
              <button title="前一帧" onClick={() => jump(frame - 1)}>
                <StepBack />
              </button>
              <button className="primary" onClick={playing ? stop : start}>
                {playing ? <Pause /> : <Play />}
                {playing ? '暂停' : '同步播放'}
              </button>
              <button title="后一帧" onClick={() => jump(frame + 1)}>
                <StepForward />
              </button>
              <span>第 {frame} 帧</span>
              <input
                aria-label="对比进度"
                className="grow"
                type="range"
                min={0}
                max={last}
                value={frame}
                onChange={(e) => jump(+e.target.value)}
              />
              <select
                aria-label="对比速度"
                value={speed}
                onChange={(e) => {
                  stop()
                  rate(+e.target.value)
                }}
              >
                {[0.25, 0.5, 1].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </div>
            {!blind && (
              <div className="row">
                {[
                  ...new Set(
                    pairItems
                      .flatMap((a) => [
                        ...(a?.generation?.framePlan?.cues ?? []),
                        ...(a?.generation?.framePlan?.pins ?? []),
                      ])
                      .map((k) => k.frame),
                  ),
                ]
                  .filter((f) => f <= last)
                  .sort((a, b) => a - b)
                  .map((f) => (
                    <button key={f} onClick={() => jump(f)}>
                      落点 {f}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </Overlay>
      )}
      {remove.confirm}
    </>
  )
}
