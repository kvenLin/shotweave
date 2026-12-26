import type { Inference } from './contracts'
import type { VideoInfo } from './video'
import type { ContinuityPlan } from './continuity'
import type { Config } from './types'

// Shared by the shot form and the worker. Never silently downgrade an explicit request.
export function resolveInference(
  options: Inference | undefined,
  engine: Pick<Config, 'engine' | 'engineVersion'>,
  plan?: ContinuityPlan,
  split = false,
  control = false,
  pose = false,
): Inference | undefined {
  const latent = !!options?.latent
  const spectral = options?.spectral ?? 'off'
  const prefixNoise = options?.prefixNoise ?? 0
  if (!latent && spectral === 'off' && prefixNoise === 0) return
  const [major, minor] = (engine.engineVersion ?? '').split('.').map(Number)
  if (engine.engine !== 'managed' || !(major > 0 || (major === 0 && minor >= 6)))
    throw Error('这些选项需要镜织独立 Tela 0.6.0 或更高版本')
  if (split || pose || control) throw Error('请使用单采并关闭结构控制和姿态重绘，或关闭 Tela 进阶选项')
  if (spectral !== 'off' && plan) throw Error('Spectral 仅用于常规单采，连续拍摄请关闭')
  if (latent && plan && (plan.mode !== 'extend' || !plan.latent))
    throw Error('潜变量仅用于常规首段或本镜原声续拍')
  if (
    prefixNoise &&
    plan?.mode !== 'extend' &&
    !(plan?.window && plan.window.estimated > 1 && plan.window.blend !== 'average')
  )
    throw Error('前缀噪声只适用于续拍或实际启用锁定、预热的多窗口')
  return { latent, spectral, prefixNoise }
}

export function inferenceArgs(options?: Inference) {
  const args: string[] = []
  if (options?.spectral && options.spectral !== 'off') args.push('--spectral', options.spectral)
  if (options?.prefixNoise) args.push('--prefix-noise-aug', String(options.prefixNoise))
  if (options?.latent) args.push('--decode=off')
  return args
}

export function comparePerformance(a?: VideoInfo, b?: VideoInfo) {
  if (!a?.performance || !b?.performance)
    return { comparable: false, reason: '旧版本缺少完整计时，仍可同帧查看' }
  if (!a.performance.input || a.performance.input !== b.performance.input)
    return { comparable: false, reason: '原文、种子、尺寸、帧数、预算或实发参考不一致，不能直接比较耗时' }
  const axes = (v: VideoInfo) => ({
    引擎: [v.engine, v.engineVersion, v.build, v.route],
    精度: [v.selected, v.quant, v.checkpoint],
    采样: [v.sampling, v.steps, v.split, v.lora],
    Spectral: v.inference?.spectral ?? 'off',
    前缀噪声: v.inference?.prefixNoise ?? 0,
    潜变量: !!v.inference?.latent,
  })
  const left = axes(a),
    right = axes(b)
  const changes = (Object.keys(left) as (keyof typeof left)[]).filter(
    (key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]),
  )
  const stats = (v: VideoInfo) => {
    const { renderMs, decodeMs = 0, stitchMs = 0, gpuMiB } = v.performance!
    return {
      engineVersion: v.engineVersion,
      build: v.build,
      model: v.model,
      seed: v.seed,
      size: v.size,
      frames: v.frames,
      sampler: v.sampling?.sampler,
      steps: v.steps,
      split: v.split?.mode,
      decoder: v.sampling?.decoder,
      spectral: v.inference?.spectral ?? 'off',
      prefixNoise: v.inference?.prefixNoise ?? 0,
      latent: !!v.inference?.latent,
      totalMs: renderMs + decodeMs + stitchMs,
      renderMs,
      decodeMs,
      stitchMs,
      gpuMiB,
      elapsedSeconds: v.elapsedSeconds,
      stepSeconds: v.sampleSeconds,
    }
  }
  const A = stats(a),
    B = stats(b)
  const comparable = changes.length <= 1 && A.totalMs > 0 && B.totalMs > 0
  return {
    comparable,
    changes,
    A,
    B,
    reason: comparable ? undefined : '同时改变了多个参数或计时无效，仅展示实测值',
    timeChangePercent: comparable ? Math.round((B.totalMs / A.totalMs - 1) * 1000) / 10 : undefined,
  }
}
