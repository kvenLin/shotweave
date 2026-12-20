import { useState } from 'react'
import { Plus, X, ScanLine } from 'lucide-react'
import { useStudio, Field } from './ui'
import type { Shot, Asset } from '../studio/types'
import { asset } from '../studio/types'
import type { Tuning } from '../studio/contracts'
import { framesFor, presetNames, sampling, secondsOf, upscalers, type Upscaler } from '../studio/quality'
import { videoModel, type splitPlan } from '../studio/video'
import './quality.css'

const usable = (a: Asset) => !a.archived && a.review !== 'changes'
const choice = (a: Asset) => (
  <option key={a.id} value={a.id}>
    {a.name}
  </option>
)

export function Quality({
  shot,
  size,
  split,
  blocked,
  update,
  count,
  setCount,
  locked,
  renderFrames,
}: {
  shot: Shot
  size: string
  split: ReturnType<typeof splitPlan>
  blocked: string
  update: (patch: Partial<Pick<Shot, 'tuning' | 'model'>>) => void
  count: number
  setCount: (n: number) => void
  locked: boolean
  renderFrames?: number
}) {
  const { p, state, show } = useStudio()
  const t = shot.tuning ?? {}
  const { pins = [], cues = [], control } = t
  const ref = shot.mode === 'reference'
  const selected = videoModel(shot.mode, shot.model, state.config).selected
  const frames = renderFrames ?? framesFor(shot)
  const set = (patch: Tuning) => update({ tuning: { ...t, ...patch } })
  const media = p.assets.filter(usable)
  const pictures = media.filter((a) => a.kind === 'image')
  const guides = media.filter((a) => a.kind === 'video' || a.kind === 'image')
  const [filter, search] = useState('')
  const visible = (a: Asset) => a.name.toLowerCase().includes(filter.trim().toLowerCase())
  const available = pictures.find((a) => visible(a) && !pins.some((x) => x.image === a.id))
  const free =
    [
      Math.floor(frames / 2),
      0,
      frames - 1,
      Math.floor(frames / 4),
      Math.floor((frames * 3) / 4),
      Math.floor(frames / 3),
    ].find((frame) => !pins.some((k) => k.frame === frame)) ?? 0
  const pinFrame =
    available?.id === shot.binding?.first ? 0 : available?.id === shot.binding?.last ? frames - 1 : free
  const frameInput = (n: number, change: (n: number) => void) => (
    <input
      aria-label="生成帧号"
      type="number"
      min={0}
      max={frames - 1}
      value={n}
      onChange={(e) => change(+e.target.value)}
    />
  )
  const next = Math.max(Math.floor(frames / 2), 1 + (cues.at(-1)?.frame ?? -1))
  const profile = (() => {
    try {
      return sampling(shot, selected, state.config.engine)
    } catch {
      return null
    }
  })()
  const method = t.split ?? 'single'
  const steps = profile?.steps ?? 0
  const modes = ['single', ...[1, 2].filter((n) => steps > n).map((n) => steps - n + '+' + n)]
  return (
    <div className="quality-box">
      <div className="two">
        <Field name="采样预设">
          <select
            disabled={locked}
            value={t.preset ?? 'auto'}
            onChange={(e) => set({ preset: e.target.value as Tuning['preset'] })}
          >
            {Object.entries(presetNames).map(([key, label]) => (
              <option
                key={key}
                disabled={(key === 'pika' && !ref) || (key === 'turbo' && (ref || selected === 'int8'))}
                value={key}
              >
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field name="视频解码">
          <select
            disabled={locked}
            value={t.decoder ?? 'int8'}
            onChange={(e) => set({ decoder: e.target.value as Tuning['decoder'] })}
          >
            <option value="int8">INT8 · 默认</option>
            <option value="fp16">FP16 · 对照</option>
          </select>
        </Field>
        <Field name="时长取整">
          <select
            disabled={!!shot.motion || !!renderFrames}
            value={t.timing ?? 'nearest'}
            onChange={(e) => set({ timing: e.target.value as Tuning['timing'] })}
          >
            <option value="nearest">最近可用帧</option>
            <option value="cover">向上留足</option>
          </select>
        </Field>
        <Field name="候选数量">
          <select disabled={locked} value={count} onChange={(e) => setCount(+e.target.value)}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '单条' : n + ' 条 · 连续种子'}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="sampling-options" role="group" aria-label="采样方式">
        {modes.map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={method === mode}
            disabled={mode !== 'single' && !!blocked}
            onClick={() => set({ split: mode })}
          >
            {mode === 'single' ? '单采' : '双采 ' + mode}
          </button>
        ))}
      </div>
      {!modes.includes(method) ? (
        <small className="split-warning">{method} 与当前步数不匹配，请重新选择。</small>
      ) : blocked ? (
        <small>{blocked}</small>
      ) : split ? (
        <>
          <div className="split-stages">
            <span>
              {split.firstSize.replace('x', ' × ')} · {split.firstSteps} 步
            </span>
            <span aria-label="潜空间放大">→</span>
            <span>
              {split.finalSize.replace('x', ' × ')} · {split.secondSteps} 步
            </span>
          </div>
          {state.selfliftReady ? (
            <small>先确定动作，再放大潜空间，最后 {split.secondSteps} 步在目标尺寸细化。</small>
          ) : (
            <button type="button" onClick={() => show('双采权重')}>
              前往环境中心安装双采权重 · 691 MB
            </button>
          )}
        </>
      ) : (
        <small>全程按 {size.replace('x', ' × ')} 采样。双采把最后一两步留给目标尺寸。</small>
      )}
      <div className="quality-readout">
        <strong>
          {frames} 帧 · {secondsOf(frames)} 秒
        </strong>
        <span>
          {profile
            ? (profile.preset === 'pika' ? 'Pika ' : '') +
              profile.sampler.toUpperCase() +
              ' · ' +
              profile.steps +
              ' 步'
            : '切换预设'}
        </span>
      </div>
      {count > 1 && (
        <small>
          依次运行 {count} 次，只添加候选。种子{' '}
          {Array.from({ length: count }, (_, i) => (shot.seed + i) >>> 0).join(' / ')}
        </small>
      )}
      {t.decoder === 'fp16' && <small>需要 FP16 视频 VAE，显存不足时改回 INT8。</small>}
      <details className="frame-controls">
        <summary>
          动作点与关键帧{' '}
          <span>
            {cues.length + pins.length} 个{control ? ' · 结构控制' : ''}
          </span>
        </summary>
        <small>
          第 0 至 {frames - 1} 帧，24 fps。
          {shot.prompt ? '手写原文需自行对齐时间。' : '动作点会写进自动提示词。'}
        </small>
        {cues.map((b, i) => (
          <div className="frame-line" key={i}>
            {frameInput(b.frame, (frame) =>
              set({ cues: cues.map((x, j) => (j === i ? { ...b, frame } : x)) }),
            )}
            <input
              aria-label="英文动作"
              value={b.english}
              maxLength={180}
              placeholder="英文动作"
              onChange={(e) =>
                set({ cues: cues.map((x, j) => (i === j ? { ...b, english: e.target.value } : x)) })
              }
            />
            <button title="移除动作点" onClick={() => set({ cues: cues.filter((x) => x !== b) })}>
              <X />
            </button>
          </div>
        ))}
        <button
          disabled={!!renderFrames || cues.length >= 8 || next >= frames}
          onClick={() => set({ cues: [...cues, { frame: next, english: '' }] })}
        >
          <Plus />
          添加动作点
        </button>
        {ref || pins.length > 0 || control ? (
          <>
            {media.length > 8 && (
              <input
                type="search"
                aria-label="筛选控制素材"
                placeholder="按名称筛选素材"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
            )}
            {pins.map((pin, i) => (
              <div className="frame-line" key={i}>
                {frameInput(pin.frame, (frame) =>
                  set({ pins: pins.map((x, j) => (j === i ? { ...pin, frame } : x)) }),
                )}
                <select
                  aria-label="关键帧图片"
                  value={pin.image}
                  onChange={(e) =>
                    set({ pins: pins.map((x, j) => (j === i ? { ...pin, image: e.target.value } : x)) })
                  }
                >
                  {pictures.filter((a) => a.id === pin.image || visible(a)).map(choice)}
                </select>
                <button title="移除关键帧" onClick={() => set({ pins: pins.filter((x) => x !== pin) })}>
                  <X />
                </button>
              </div>
            ))}
            <button
              disabled={!!renderFrames || !available || pins.length >= 6 || !ref}
              onClick={() => available && set({ pins: [...pins, { frame: pinFrame, image: available.id }] })}
            >
              <Plus />
              固定画面到指定帧
            </button>
            <small>用完整构图锁定落点。人物定妆图保留作普通参考。</small>
            <Field name="结构引导 · Ref2VA INT8">
              <select
                aria-label="结构引导素材"
                value={control?.asset ?? ''}
                disabled={!!renderFrames && !control}
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) return set({ control: undefined })
                  update({
                    model: 'int8',
                    tuning: {
                      ...t,
                      control: { kind: 'pose', strength: 1, start: 0, end: 0.75, ...control, asset: id },
                    },
                  })
                }}
              >
                <option value="">关闭</option>
                {guides.filter((a) => a.id === control?.asset || visible(a)).map(choice)}
              </select>
            </Field>
            {control && (
              <>
                <Field name="输入方式">
                  <select
                    value={control.extract ?? control.kind}
                    onChange={({ target: { value: v } }) =>
                      set({
                        control: {
                          ...control,
                          kind: v === 'edges' || v === 'canny' ? 'canny' : v === 'depth' ? 'depth' : 'pose',
                          extract: v === 'edges' || v === 'single' || v === 'pair' ? v : undefined,
                        },
                      })
                    }
                  >
                    <option value="pose">已提取 · 骨架</option>
                    <option value="depth">已提取 · 深度</option>
                    <option value="canny">已提取 · 边缘</option>
                    <option value="single">从视频提取 · 单人骨架</option>
                    <option value="pair">从视频提取 · 左右双人骨架</option>
                    <option value="edges">从视频提取 · 边缘</option>
                  </select>
                </Field>
                <div className="control-sliders">
                  {(['strength', 'start', 'end'] as const).map((key, i) => (
                    <Field key={key} name={['强度', '起点', '终点'][i]}>
                      <input
                        aria-label={key}
                        type="number"
                        min={i ? 0 : 0.05}
                        max={i ? 1 : 3}
                        step=".05"
                        value={control[key]}
                        onChange={(e) => set({ control: { ...control, [key]: +e.target.value } })}
                      />
                    </Field>
                  ))}
                </div>
                <small>
                  起止为采样比例。只切换本镜至 INT8。提取骨架需
                  RTMPose，双人需分居左右，交叉遮挡请用预制骨架。
                </small>
              </>
            )}
          </>
        ) : (
          <small>多参考模式可固定中间构图，也可用骨架、边缘或深度引导。</small>
        )}
      </details>
    </div>
  )
}

export function Upscale() {
  const { p, s, act, show } = useStudio()
  const [upscaler, select] = useState<Upscaler>('sr')
  const [strength, set] = useState(0.45)
  const [image, choose] = useState('')
  const [detail, write] = useState('')
  const ref = upscaler === 'refvsr'
  const source = asset(p, s.take)
  const pictures = p.assets.filter((a) => a.kind === 'image' && usable(a))
  return (
    <>
      <h3>视频超分</h3>
      <select aria-label="超分模型" value={upscaler} onChange={(e) => select(e.target.value as Upscaler)}>
        {Object.entries(upscalers).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      {ref && (
        <>
          <Field name="参考图">
            <select value={image} onChange={(e) => choose(e.target.value)}>
              <option value="">选择定妆或场景图</option>
              {pictures.map(choice)}
            </select>
          </Field>
          <Field name="细节提示">
            <textarea
              rows={3}
              value={detail}
              maxLength={4000}
              onChange={(e) => write(e.target.value)}
              placeholder="描述要保留的衣纹、皮肤和光线"
            />
          </Field>
        </>
      )}
      {(upscaler === 'relay' || upscaler === 'sr') && (
        <Field name={'细节强度 · ' + Math.round(strength * 100) + '%'}>
          <input
            type="range"
            min=".05"
            max="1"
            step=".05"
            value={strength}
            onChange={(e) => set(+e.target.value)}
          />
        </Field>
      )}
      <small>
        {source?.enhancement
          ? '请切回原片，避免重复放大。'
          : source
            ? '从完整原片生成 ' + source.width * 2 + ' × ' + source.height * 2 + ' 候选，保留原声和当前选片。'
            : '先选定原片，再生成放大版本。'}
      </small>
      <button
        disabled={!source || !!source.enhancement || (ref && (!image || !detail.trim()))}
        onClick={async () => {
          if (
            await act('generate_shot', {
              project: p.id,
              shot: s.id,
              kind: 'enhance',
              strength,
              upscaler,
              ...(ref ? { referenceImages: [image], detailPrompt: detail } : {}),
            })
          )
            show('任务队列')
        }}
      >
        <ScanLine />
        开始超分
      </button>
    </>
  )
}
