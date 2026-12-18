export const scopes = ['read', 'write', 'generate', 'export', 'install'] as const
export type Scope = (typeof scopes)[number]
export type Review = 'pending' | 'approved' | 'changes'
export type Media = 'image' | 'audio' | 'video'
export type Action = 'image' | 'video' | 'enhance' | 'export' | 'install'
export type Mode = 'text' | 'reference' | 'frames'
export type Actor = 'human' | 'agent' | 'worker'
export type Asset = {
  id: string
  name: string
  kind: Media
  file: string
  thumbnail: string
  width: number
  height: number
  duration: number
  created: string
  review: Review
  note: string
  parent?: string
  recipe?: string
}
export type Shot = {
  id: string
  title: string
  description: string
  english: string
  dialogue: string
  notes: string
  seconds: number
  mode: Mode
  model: string
  seed: number
  steps: number
  style: string
  refs: string[]
  prompt: string
  images: string[]
  takes: string[]
  take: string
  trimIn: number
  trimOut: number
  volume: number
  feedback: string
  review: Review
}
export type Project = {
  id: string
  title: string
  idea: string
  script: string
  look: string
  ratio: string
  rev: number
  updated: string
  shots: Shot[]
  assets: Asset[]
  scriptReview: Review
  scriptNote: string
  music: string
  musicGain: number
  rights: Scope[]
  exports: { id: string; name: string; when: string; path: string; duration: number }[]
}
export type Job = {
  id: string
  project: string
  shot: string
  title: string
  action: Action
  created: string
  updated: string
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  message: string
  progress: number
  actor: Actor
  recipe: any
  result?: string
}
export type Config = {
  data: string
  models: string
  cache: string
  exports: string
  tela: string
  ffmpeg: string
  python: string
  port: number
  engine: 'auto' | 'mcp' | 'cli'
  budget: string
  version: string
  profile: string
  mirror: boolean
  agent: boolean
  activeOnly: boolean
  allowSetup: boolean
  paused: boolean
  apiBase: string
  apiModel: string
  keyEnv: string
}
export type Entry = { actor: Actor; at: string; action: string; detail: string; project: string }
export const ratios = ['16:9', '9:16', '4:3', '3:4', '1:1']
export const presets = ['电影写实', '温柔日常', '悬疑夜景', '纪实观察', '自然风光', '产品特写']
export const newShot: Omit<Shot, 'id'> = {
  title: '未命名镜头',
  description: '',
  english: '',
  dialogue: '',
  notes: '',
  seconds: 5,
  mode: 'text',
  model: 'auto',
  seed: 42,
  steps: 8,
  style: '电影写实',
  refs: [],
  prompt: '',
  images: [],
  takes: [],
  take: '',
  trimIn: 0,
  trimOut: 0,
  volume: 1,
  feedback: '',
  review: 'pending',
}
export function duration(s: Shot) {
  return s.take ? Math.max(0, s.trimOut - s.trimIn) : s.seconds
}
export function tc(v: number) {
  const f = Math.max(0, Math.floor(v * 24 + 0.0001))
  return [Math.floor(f / 1440), Math.floor(f / 24) % 60, f % 24]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
}
export const frame = (v: number) => Math.round(v * 24) / 24
export const asset = (p: Project, id: string) => p.assets.find((a) => a.id === id)
export function blocks(p: Project) {
  const b: string[] = []
  if (p.scriptReview !== 'approved') b.push('剧本待人工通过')
  if (!p.shots.length) b.push('还没有镜头')
  p.shots.forEach((s, i) => {
    const a = asset(p, s.take)
    if (!a || duration(s) < 1 / 24 || s.trimOut > a.duration + 0.022)
      b.push('镜头 ' + (i + 1) + ' 缺少有效视频')
    else if (s.review !== 'approved' || a.review !== 'approved') b.push('镜头 ' + (i + 1) + ' 需人工确认选片')
  })
  if (p.music && asset(p, p.music)?.review !== 'approved') b.push('配乐待确认')
  return b
}
