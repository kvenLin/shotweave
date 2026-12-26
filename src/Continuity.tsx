import { Film, CornerDownRight, Layers } from 'lucide-react'
import { type Continuity, type ContinuityPlan, planContinuity } from '../studio/continuity'
import { type Project, type Shot, asset } from '../studio/types'
import { Field } from './ui'

export function previewPlan(p: Project, shot: Shot, c?: Continuity, latent = false) {
  if (!c) return {}
  try {
    if (shot.seconds < 2 || shot.seconds > 30 || (c.mode === 'extend' && (c.seconds < 1 || c.seconds > 15)))
      throw Error('请填写有效的拍摄时长')
    return { plan: planContinuity(p, shot, c, latent) }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

export function ContinuityControls({
  p,
  s,
  value: c,
  onChange: set,
  plan,
  error,
  dirty,
}: {
  p: Project
  s: Shot
  value?: Continuity
  onChange: (value: Continuity | undefined) => void
  plan?: ContinuityPlan
  error?: string
  dirty: boolean
}) {
  const prev = p.shots[p.shots.findIndex((x) => x.id === s.id) - 1]
  const w = plan?.window
  return (
    <section className="continuity">
      <div role="group" aria-label="连续拍摄方式">
        <button aria-pressed={!c} disabled={s.seconds > 15} onClick={() => set(undefined)}>
          <Film />
          常规
        </button>
        <button aria-pressed={c?.mode === 'long'} onClick={() => set({ mode: 'long' })}>
          <Layers />
          长镜头
        </button>
        <button
          aria-pressed={c?.mode === 'extend'}
          disabled={dirty}
          title={dirty ? '先保存或撤销参数修改' : '从已选剪辑续拍'}
          onClick={() =>
            set({ mode: 'extend', source: s.take || !prev ? 'current' : 'previous', seconds: 4 })
          }
        >
          <CornerDownRight />
          续拍
        </button>
      </div>
      {!c && (
        <small>
          {dirty ? '保存本镜后可从已选片段续拍。' : '按显存预算自动调度。长镜头可指定重叠区与融合方式。'}
        </small>
      )}
      {c?.mode === 'long' && (
        <>
          <div className="two">
            <Field name="窗口长度">
              <select
                value={c.windowFrames ?? 90}
                onChange={(e) => set({ ...c, windowFrames: Number(e.target.value) as typeof c.windowFrames })}
              >
                {[56, 73, 90, 107, 124, 141].map((n) => (
                  <option value={n} key={n}>
                    {n} 帧 · {(n / 24).toFixed(1)}s
                  </option>
                ))}
              </select>
            </Field>
            <Field name="重叠区">
              <select
                value={c.overlap ?? 22}
                onChange={(e) => set({ ...c, overlap: e.target.value === '39' ? 39 : 22 })}
              >
                <option value={22}>22 帧</option>
                <option value={39}>39 帧</option>
              </select>
            </Field>
          </div>
          <Field name="融合方式">
            <select
              value={c.blend ?? (s.steps > 1 ? 'warmup' : 'pin')}
              onChange={(e) => set({ ...c, blend: e.target.value as typeof c.blend })}
            >
              <option value="warmup">联合去噪 · 连续动作</option>
              <option value="pin">锁定前段 · 口型优先</option>
              <option value="average">加权融合 · 视频引导</option>
            </select>
          </Field>
        </>
      )}
      {c?.mode === 'extend' && (
        <>
          <Field name="从实际出点接拍">
            <select
              value={c.source}
              onChange={(e) => set({ ...c, source: e.target.value === 'current' ? 'current' : 'previous' })}
            >
              <option value="current">本镜 · 保留选段再向后拍</option>
              <option value="previous" disabled={!prev}>
                前镜 · 只生成新增部分
              </option>
            </select>
          </Field>
          <div className="two">
            <Field name="新增秒数">
              <input
                type="number"
                min={1}
                max={15}
                step={0.25}
                value={c.seconds}
                onChange={(e) => set({ ...c, seconds: Number(e.target.value) })}
              />
            </Field>
            <Field name="参考长度">
              <select
                value={c.historyFrames ?? 39}
                onChange={(e) =>
                  set({
                    ...c,
                    historyFrames: Number(e.target.value) as typeof c.historyFrames,
                    audio: e.target.value !== '22',
                  })
                }
              >
                <option value={22}>22 帧 · 无声</option>
                <option value={39}>39 帧</option>
                <option value={90}>90 帧</option>
              </select>
            </Field>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              disabled={c.historyFrames === 22}
              checked={c.historyFrames !== 22 && c.audio !== false}
              onChange={(e) => set({ ...c, audio: e.target.checked })}
            />
            沿用原声上下文
          </label>
          {plan?.mode === 'extend' && (
            <small>
              {asset(p, plan.take)?.name} · 出点 {plan.trimOut.toFixed(2)}s<br />
              参考区不重复播放，生成后作为独立候选。
            </small>
          )}
        </>
      )}
      {error && <div className="notice error">{error}</div>}
      {plan && (
        <div className="take-summary">
          <strong>{(plan.outputFrames / 24).toFixed(2)} 秒</strong>
          <span>{plan.outputFrames} 帧 · 24 fps</span>
          {w && (
            <div className="window-track" aria-hidden>
              {Array.from({ length: w.estimated }, (_, i) => {
                const start = i * (w.frames - w.overlap)
                return (
                  <i
                    key={i}
                    style={{
                      left: (start / plan.renderFrames) * 100 + '%',
                      width: (Math.min(w.frames, plan.renderFrames - start) / plan.renderFrames) * 100 + '%',
                      top: (i % 2) * 7,
                    }}
                  />
                )
              })}
            </div>
          )}
          <small>
            引擎推理 {plan.renderFrames} 帧
            {w && (w.estimated > 1 ? ' · 预计 ' + w.estimated + ' 个窗口' : ' · 单窗口')}
            {plan.mode === 'extend' && plan.latent
              ? '，新增 ' +
                plan.added +
                ' 帧（目标 ' +
                plan.requestedFrames +
                '），按 17 帧向上对齐后统一解码。'
              : '，按目标时长对齐音画。'}
          </small>
        </div>
      )}
    </section>
  )
}
