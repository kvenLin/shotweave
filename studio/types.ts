export const projectScopes = [
  'read',
  'write',
  'generate_image',
  'generate_video',
  'generate_music',
  'generate_sound',
  'export',
] as const
export type ProjectScope = (typeof projectScopes)[number]
export type Scope = ProjectScope | 'install'
export const scopeLabels: Record<Scope, string> = {
  read: '读取',
  write: '编辑',
  generate_image: '图片生成',
  generate_video: '视频生成',
  generate_music: '本地音乐生成',
  generate_sound: 'ChatGPT Sound 云端音频',
  export: '明确要求后导出',
  install: '安装',
}

// Only migrate stored projects. A stale settings form must never restore both grants.
export function loadProjectRights(value: unknown): ProjectScope[] {
  if (!Array.isArray(value)) return []
  const rights = new Set(value)
  if (rights.has('generate') && !rights.has('generate_image') && !rights.has('generate_video')) {
    rights.add('generate_image')
    rights.add('generate_video')
  }
  return projectScopes.filter((scope) => rights.has(scope))
}

export function hasRight(rights: readonly ProjectScope[] | undefined, scope: Scope) {
  return scope !== 'install' && !!rights?.includes('read') && rights.includes(scope)
}

export type Review = 'pending' | 'approved' | 'changes'
export type Media = 'image' | 'audio' | 'video'
export type Action = 'image' | 'music' | 'sound' | 'video' | 'enhance' | 'repair' | 'export' | 'install'
export const jobScope = {
  image: 'generate_image',
  music: 'generate_music',
  sound: 'generate_sound',
  video: 'generate_video',
  enhance: 'generate_video',
  repair: 'generate_video',
  export: 'export',
  install: 'install',
} as const satisfies Record<Action, Scope>
export type Mode = 'text' | 'reference' | 'frames'
export type Actor = 'human' | 'agent' | 'worker'
export type Target = 'first' | 'last' | 'reference'
export type Voice = { role: string; audio: string }
export type Character = Voice & {
  aliases?: string[]
  portrait?: string
  portraitConfirmed?: boolean
  voiceConfirmed?: boolean
  description?: string
}
export type ImageTask = {
  artAttempt?: number
  repairOf?: string
  artRoot?: string
  id: string
  shot?: string
  role?: string
  target: Target | 'portrait'
  request?: string
  source?: string
  note: string
  state: 'pending' | 'claimed' | 'returned' | 'cancelled' | 'failed'
  created: string
  updated: string
  provider?: 'codex_imagegen' | 'client_api' | 'manual'
  direct?: boolean
  workspace?: string
  scheduled?: boolean
  awaitingRenderer?: boolean
  expires?: number
  leaseHash?: string
  result?: string
  message?: string
  fingerprint?: string
}
export type Binding = { first: string; last: string; extras: string[]; voices: Voice[] }
export type Advice = 'keep' | 'redo' | 'optional'
export type Assessment = { reason: string; first: Advice; last: Advice; fingerprint: string; at: string }
export type TakeReview = {
  by?: Actor
  lesson?: import('./contracts').Lesson
  observations?: import('./contracts').Observations
  recommendation: 'use' | 'trim' | 'retake' | 'check'
  performance: string
  sound: string
  at: string
  range?: { start: number; end: number }
}
export type RequestNote = {
  id: string
  batch?: string
  area: 'story' | Target | 'voice' | 'prompt' | 'video' | 'assessment'
  body: string
  at: string
  answer?: string
  closed?: boolean
}
export type Asset = {
  sound?: import('./audio-route').SoundSource
  ace?: import('./music').MusicSource
  screening?: import('./screening').Screening
  retake?: RetakeRecord
  enhancement?: import('./video').EnhancementInfo
  motionSource?: import('./motion').Motion
  motionCheck?: import('./motion').MotionCheck
  motionError?: string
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
  repair?: {
    previous: string
    trimIn: number
    trimOut: number
    motionFrames?: number
    region?: { left: number; top: number; right: number; bottom: number; anchors: { x: number; y: number }[] }
    sound?: {
      start: number
      end: number
      roomStart: number
      roomEnd: number
      roomGainDb: number
      preserve?: { start: number; end: number; gainDb: number; fadeIn: number; fadeOut: number }[]
      effect?: { asset: string; start: number; end: number; at: number; stretch: number; gainDb: number }
    }
  }
  cutSource?: {
    shot: string
    time: number
    edge: 'in' | 'out'
    offsetFrames: number
    trimIn: number
    trimOut: number
  }
  generation?: import('./video').VideoInfo
  recipe?: string
  target?: ImageTask['target']
  origin?: string
  role?: string
  archived?: boolean
  seed?: number
}
export type Shot = {
  art?: import('./art-model').Staging
  mv?: import('./music').MusicCue
  acting?: import('./contracts').Acting | null
  tuning?: import('./contracts').Tuning
  motion?: import('./motion').Motion
  id: string
  title: string
  description: string
  english: string
  dialogue: string
  notes: string
  seconds: number
  mode: Mode
  // Absent for legacy shots. Keep their saved mode and historical output defaults.
  modeSource?: 'auto' | 'manual'
  model: string
  seed: number
  steps: number
  style: string
  refs: string[]
  binding?: Binding
  roles?: string[]
  assessment?: Assessment
  requests?: RequestNote[]
  prompt: string
  images: string[]
  takes: string[]
  // Persist ordinal numbers on the first deletion, including the highest number ever issued.
  takeNumbers?: Record<string, number>
  lastTakeNumber?: number
  takeReviews?: Record<string, TakeReview>
  savedCuts?: Record<string, { trimIn: number; trimOut: number; volume: number }>
  take: string
  trimIn: number
  trimOut: number
  volume: number
  feedback: string
  review: Review
}
export type Film = {
  imported?: boolean
  importedBy?: 'agent' | 'human'
  sourceHash?: string
  id: string
  name: string
  path: string
  when: string
  duration: number
  label?: string
  note?: string
  final?: boolean
  archived?: boolean
  width?: number
  height?: number
  revision?: number
  count?: number
  cover?: string
}
export type LibraryItem = Film & {
  project: string
  projectTitle: string
  projectRevision: number
  version: number
  available: boolean
  bytes: number
}
export type Project = {
  art?: import('./art-model').ArtPlan
  artStyles?: import('./art-model').SavedStyle[]
  workflow?: import('./workflow-model').Workflow
  budgetPlan?: { id: string; limit: number; minutes: number; since: string }
  playbook?: { id: string; lesson: import('./contracts').Lesson; at: string }[]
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
  cast?: Character[]
  imageTasks?: ImageTask[]
  shareGlobal?: boolean
  scriptReview: Review
  scriptNote: string
  music: string
  musicGain: number
  mv?: import('./music').MusicTimeline
  rights: ProjectScope[]
  exports: Film[]
}
export type RetakeRecord = {
  base: string
  campaign: string
  variable: 'prompt' | 'seed'
  goal: string
  estimated: number
}
export type Job = {
  workspace?: string
  reviewWait?: string
  resumable?: boolean
  sound?: { kind: import('./audio-route').SoundBrief['kind']; seconds?: number; recoverable?: boolean }
  retake?: RetakeRecord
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
  started?: string
  video?: import('./video').VideoInfo
  batch?: { id: string; index: number; count: number }
  enhancement?: import('./video').EnhancementInfo
  gpu?: { used: number; total: number; load: number }
  music?: {
    operation?: 'draft' | 'sing' | 'analyze' | 'auto'
    source?: string
    phraseCount?: number
    session?: string
    bpm?: number
    peakMiB?: number
    seconds?: number
    released?: boolean
  }
  download?: { bytes: number; total: number; rate: number }
  elapsedSeconds?: number
  etaSeconds?: number
  position?: number
  retryOf?: string
  recipe: any
  result?: string
  resultRemoved?: boolean
}
export type Config = {
  data: string
  models: string
  cache: string
  exports: string
  tela: string
  ace?: string
  ffmpeg: string
  python: string
  port: number
  engine: 'managed' | 'auto' | 'mcp' | 'cli'
  engineVersion: string
  budget: string
  version: string
  profile: string
  mirror: boolean
  agent: boolean
  activeOnly: boolean
  shareGlobalByDefault: boolean
  allowSetup: boolean
  paused: boolean
  apiBase: string
  apiModel: string
  keyEnv: string
}
export type Entry = { actor: Actor; at: string; action: string; detail: string; project: string }
export const ratios = ['16:9', '9:16', '4:3', '3:4', '1:1', '2.39:1']
export const presets = ['电影写实', '温柔日常', '悬疑夜景', '纪实观察', '自然风光', '产品特写']
export const newShot: Omit<Shot, 'id'> = {
  title: '未命名镜头',
  description: '',
  english: '',
  dialogue: '',
  notes: '',
  seconds: 5,
  mode: 'text',
  modeSource: 'auto',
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
export function takeNumber(s: Shot, id: string) {
  return s.takeNumbers?.[id] ?? s.takes.length - s.takes.indexOf(id)
}
export function duration(s: Shot) {
  return s.take ? Math.max(0, s.trimOut - s.trimIn) : s.mv ? (s.mv.end - s.mv.start) / 24 : s.seconds
}
export function tc(v: number) {
  const f = Math.max(0, Math.floor(v * 24 + 0.0001))
  return [Math.floor(f / 1440), Math.floor(f / 24) % 60, f % 24]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
}
export const frame = (v: number) => Math.round(v * 24) / 24
// Render uses [trimIn, trimOut) and rounds the duration once, not each endpoint.
export function cutInfo(s: Shot) {
  if (!s.take) return null
  const frames = Math.round(24 * duration(s))
  return {
    take: s.take,
    trimIn: s.trimIn,
    trimOut: s.trimOut,
    volume: s.volume,
    frames,
    lastTime: frames > 0 ? s.trimIn + (frames - 1) / 24 : null,
  }
}
export function cutReferences(p: Project, s: Shot) {
  return s.refs.flatMap((id) => {
    const item = asset(p, id)
    const ref = item?.cutSource
    if (!ref) return []
    const source = p.shots.find((x) => x.id === ref.shot)
    const stale =
      !source || source.take !== item.parent || source.trimIn !== ref.trimIn || source.trimOut !== ref.trimOut
    return [{ asset: id, take: item.parent, ...ref, stale }]
  })
}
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
  const master = asset(p, p.music)
  if (p.mv) {
    if (!master || master.kind !== 'audio' || master.archived || master.review !== 'approved')
      b.push('MV 主音乐待确认')
    else if (
      p.shots.reduce((n, s) => n + Math.round(duration(s) * 24), 0) > Math.ceil(master.duration * 24 - 1e-6)
    )
      b.push('画面长于主音乐，请缩短剪辑或更换主音乐')
    for (const t of p.mv.tracks) {
      const a = asset(p, t.asset)
      if (!t.muted && t.gain > 0 && (!a || a.kind !== 'audio' || a.archived || a.review !== 'approved'))
        b.push('附加音轨待确认 · ' + (a?.name || '素材缺失'))
    }
  } else if (p.music && master?.review !== 'approved') b.push('配乐待确认')
  return b
}
