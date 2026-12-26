import { Field, useStudio } from './ui'
import type { Inference } from '../studio/contracts'
import type { Continuity } from '../studio/continuity'
import { asset } from '../studio/types'
import { resolveInference } from '../studio/inference'

export function InferenceOptions({
  value,
  set,
  continuity,
  size,
  blocked,
}: {
  value: Inference
  set: (v: Inference) => void
  continuity?: Continuity
  size: string
  blocked: boolean
}) {
  const { s, p, state } = useStudio()
  const parent = asset(p, s.take)?.generation
  const extend = continuity?.mode === 'extend'
  const on = !!(value.latent || (value.spectral && value.spectral !== 'off') || value.prefixNoise)
  let hint = ''
  try {
    resolveInference({ latent: true }, state.config, undefined, blocked)
  } catch (e) {
    hint = (e as Error).message
  }
  const canUse =
    !continuity || (extend && continuity.source === 'current' && !!parent?.latent && parent.size === size)
  return (
    <details className="tela-options">
      <summary>Tela 进阶{on ? ' · 已启用' : ' · 可选'}</summary>
      <div className="stack">
        {hint ? (
          <small>{hint}</small>
        ) : (
          <>
            {!continuity && (
              <Field
                name="Spectral 加速"
                hint={
                  value.spectral === 'speed'
                    ? '密集参考也会降采样，留意角色细节。'
                    : '建议固定种子，生成后在同帧对比里核对画质与耗时。'
                }
              >
                <select
                  value={value.spectral ?? 'off'}
                  onChange={(e) => set({ ...value, spectral: e.target.value as Inference['spectral'] })}
                >
                  <option value="off">关闭 · 标准采样</option>
                  <option value="on">开启 · 保持参考分辨率</option>
                  <option value="speed">速度优先 · 含密集参考</option>
                </select>
              </Field>
            )}
            {(!continuity || extend) && (
              <>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={!!value.latent}
                    disabled={!value.latent && !canUse}
                    onChange={(e) => set({ ...value, latent: e.target.checked })}
                  />
                  {extend ? '音画潜变量续拍 · 统一解码' : '保留音画潜变量'}
                </label>
                <small>
                  {!extend
                    ? '为后续接拍保存额外数据，删除未被引用的版本时一并清理。'
                    : !canUse
                      ? '需要本镜保留潜变量的完整选片，尺寸保持一致。'
                      : '沿用 39 或 90 帧原声，保留整段潜变量。新增时长向上对齐到 17 帧的倍数。'}
                </small>
              </>
            )}
            {continuity && (
              <Field
                name="前缀噪声"
                hint="只影响续拍或多窗口的历史画面条件。数值越高，衔接处的变化可能越大。"
              >
                <select
                  value={value.prefixNoise ?? 0}
                  onChange={(e) => set({ ...value, prefixNoise: Number(e.target.value) })}
                >
                  <option value={0}>关闭 · 0</option>
                  <option value={0.05}>轻微 · 0.05</option>
                  <option value={0.1}>适中 · 0.10</option>
                  <option value={0.2}>较强 · 0.20</option>
                </select>
              </Field>
            )}
          </>
        )}
        {on && (
          <button className="link" onClick={() => set({})}>
            恢复默认
          </button>
        )}
      </div>
    </details>
  )
}
