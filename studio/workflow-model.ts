import type { Review } from './types'

export const modes = { collaborative: '协作模式', auto: '全自动模式', director: '专业导演模式' } as const
export type ModeName = keyof typeof modes
export const checkpoints = {
  script: '剧本与创意',
  art: '美术方向',
  cast: '角色与造型',
  music: '音乐与音轨',
  board: '分镜设计',
  frames: '逐镜参考图',
  pilot: '关键镜头试拍',
  shots: '逐镜选片',
} as const
export type Gate = keyof typeof checkpoints
export const anchors = {
  audio: '音频生成前',
  images: '出图前',
  video: '拍摄前',
  batch: '批量拍摄前',
  export: '导出前',
} as const
export type Anchor = keyof typeof anchors
export type Milestone = { title: string; before: Anchor; detail?: string }
export type FlowSettings = {
  mode: ModeName
  suspended: boolean
  checkpoints: Partial<Record<Gate, boolean>>
  milestones: Milestone[]
  pilots: string[]
  brief: string
}
export type FlowDecision = { decision: Review; note: string; at: string; digest: string }
export type Workflow = FlowSettings & {
  decisions: Record<string, FlowDecision>
  proposal?: FlowSettings
  history: { at: string; detail: string }[]
}
export function defaultFlow(): Workflow {
  return {
    mode: 'collaborative',
    suspended: false,
    checkpoints: {},
    milestones: [],
    pilots: [],
    brief: '',
    decisions: {},
    history: [],
  }
}
export function enabled(flow: FlowSettings, key: Gate) {
  return (
    flow.checkpoints[key] ??
    (flow.mode === 'director' || (flow.mode === 'collaborative' && key !== 'frames' && key !== 'shots'))
  )
}
export type ReviewItem = {
  key: string
  gate: Gate | 'custom'
  before: Anchor
  title: string
  detail: string
  state: Review | 'missing'
  note: string
  assets: string[]
  shot?: string
  job?: string
  pilot?: boolean
  required: boolean
}
