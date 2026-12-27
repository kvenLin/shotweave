import { asset, type Config, type Project, type Shot } from './types'
import type { ContinuityPlan, Seam } from './continuity'

// Persist the precision separately from the family. "fl" is the original INT4 setting.
export const precisions = { fl: 'INT4', nv: 'NVFP4', int8: 'INT8' } as const
export type Precision = keyof typeof precisions
export const videoProfiles = {
  fl: { single: 'fl', reference: 'ref', quant: 'w4a8' },
  nv: { single: 'nv', reference: 'ref_nv', quant: 'nvfp4' },
  int8: { single: 'int8', reference: 'ref_int8', quant: 'int8' },
} as const
export function videoModel(mode: Shot['mode'], model: string, config: Pick<Config, 'profile'>) {
  const key = model === 'auto' ? config.profile : model
  if (!Object.hasOwn(videoProfiles, key)) throw Error('未知视频权重，请重新选择')
  const ref = mode === 'reference'
  const row = videoProfiles[key as Precision]
  return {
    selected: ref ? row.reference : row.single,
    quant: row.quant,
    model: (ref ? 'Ref2VA ' : 'FL2VA ') + precisions[key as Precision],
  }
}

const sizes: Record<string, string[]> = {
  '9:16': ['288x512', '704x1248', '1088x1920', '864x1536'],
  '16:9': ['512x288', '1248x704', '1920x1088', '1536x864'],
  '4:3': ['512x384', '1024x768', '1440x1088'],
  '3:4': ['384x512', '768x1024', '1088x1440'],
  '1:1': ['416x416', '864x864', '1088x1088'],
  '2.39:1': ['608x256', '1280x544', '1920x800'],
}
export const qualities = ['draft', 'standard', 'large', 'wide'] as const
export function hasPerformers(s: Shot) {
  return !!(s.roles?.length || s.dialogue.trim() || s.binding?.voices.some((v) => v.audio))
}
// Resolve only new, uncommitted shots. Selecting text/frames explicitly always wins.
export function preferReferences(s: Shot) {
  if (s.modeSource !== 'auto' || s.mode !== 'text' || s.takes.length) return
  if (s.binding?.extras.length || s.refs.length || hasPerformers(s)) s.mode = 'reference'
  else if (s.binding?.first || s.binding?.last) s.mode = 'frames'
}
// Production, inspect_prompt and generate_shot share this fallback. A selected take
// remembers its render size independently of the current workstation's precision.
export function defaultQuality(p: Project, s: Shot): string {
  const prior = s.take && asset(p, s.take)?.generation?.quality
  if (prior && sizes[p.ratio]?.[qualities.findIndex((q) => q === prior)]) return prior
  return s.modeSource && s.mode === 'reference' && hasPerformers(s) ? 'large' : 'standard'
}
export function videoSize(ratio: string, quality: string) {
  const size = sizes[ratio]?.[qualities.findIndex((k) => k === quality)]
  if (!size) throw Error('当前画幅不支持该尺寸，864 级仅用于 16:9 或 9:16')
  return size
}
export function splitBlock(engine: Config['engine'], continuous: boolean, pose = false) {
  if (engine === 'mcp') return '双采需要镜织独立引擎或本机 CLI，请调整生成引擎'
  if (continuous || pose) return '长镜头、续拍和局部重绘仅支持单采'
  return ''
}
// Tela lifts latents once. Round each half up to the next 32-pixel grid, never the requested output.
export function splitPlan(mode: string | undefined, steps: number, size: string) {
  if (mode === undefined || mode === 'single') return
  const [firstSteps, secondSteps] = mode.split('+').map(Number)
  if (!/^[1-9]\d?\+[12]$/.test(mode) || firstSteps + secondSteps !== steps)
    throw Error('双采步数需合计 ' + steps + ' 步，后段为 1 或 2 步。请重新选择采样方式')
  const firstSize = size
    .split('x')
    .map((n) => Math.ceil(Number(n) / 64) * 32)
    .join('x')
  return { mode, firstSteps, secondSteps, firstSize, finalSize: size }
}
export type VideoInfo = ReturnType<typeof videoModel> & {
  music?: import('./music').MusicSpan
  inference?: import('./contracts').Inference
  latent?: { frames: number; segments: number; bytes: number; sha256: string; mediaSha256: string }
  performance?: { input: string; renderMs: number; decodeMs?: number; stitchMs?: number; gpuMiB?: number }
  revision?: number
  references?: { asset: string; sha256: string; role: 'reference' | 'control' | 'history' | 'music' }[]
  peakGiB?: number
  devicePeakMiB?: number
  elapsedSeconds?: number
  sampling?: ReturnType<typeof import('./quality').sampling>
  split?: NonNullable<ReturnType<typeof splitPlan>> & { upscaler: string }
  framePlan?: ReturnType<typeof import('./quality').controlPlan>
  frames?: number
  renderSeconds?: number
  pose?: import('./pose').PosePlan
  poseReport?: import('./pose').PoseReport
  poseCheck?: import('./pose').PoseCheck
  poseCheckFailed?: boolean
  continuity?: ContinuityPlan
  seams?: Seam[]
  seamCheckFailed?: boolean
  windowCount?: number
  historyAudio?: boolean
  size: string
  budget: string
  engine: Config['engine']
  checkpoint: string
  seed: number
  steps: number
  seconds: number
  mode: Shot['mode']
  quality: string
  engineVersion?: string
  build?: string
  routeReason?: string
  route?: 'cli' | 'mcp'
  batch?: string
  workflow?: string
  lora?: string
  step?: number
  totalSteps?: number
  sampleSeconds?: number
}
export const samplingLabel = (v: VideoInfo) => (v.split ? '双采 ' + v.split.mode : '单采')
export type EnhancementInfo = {
  upscaler: import('./quality').Upscaler
  strength: number
  take: string
  budget: Config['budget']
  referenceImages: string[]
  detailPrompt?: string
}
