import type { LibraryItem } from './types'

export const channels = ['bilibili', 'douyin', 'xiaohongshu'] as const
export type Channel = (typeof channels)[number]
// Conservative editing limits. The creator page remains authoritative.
export const sites = {
  bilibili: {
    name: '哔哩哔哩',
    short: 'B站',
    limit: 80,
    body: 2000,
    entry: 'https://member.bilibili.com/platform/upload/video/frame',
    manage: 'https://member.bilibili.com/platform/upload-manager/article',
  },
  douyin: {
    name: '抖音',
    short: '抖音',
    limit: 30,
    body: 1000,
    entry: 'https://creator.douyin.com/creator-micro/content/upload',
    manage: 'https://creator.douyin.com/creator-micro/content/manage',
  },
  xiaohongshu: {
    name: '小红书',
    short: '小红书',
    limit: 20,
    body: 1000,
    entry: 'https://creator.xiaohongshu.com/publish/publish?from=homepage&target=video',
    manage: 'https://creator.xiaohongshu.com/new/note-manager',
  },
} as const

export const steps = {
  queued: '排队中',
  opening: '打开创作页',
  uploading: '上传中',
  filling: '填写中',
  submitting: '正在提交',
  submitted: '已提交',
  manual: '手动提交',
  attention: '待接手',
  unknown: '待核实',
  failed: '未上传',
  cancelled: '已停止',
  withdrawn: '已确认未发',
}
export type Step = keyof typeof steps
export const ongoing = (s: Step) => ['queued', 'opening', 'uploading', 'filling', 'submitting'].includes(s)
export const sent = (s: Step) => s === 'submitted' || s === 'manual'
export const held = (s: Step) => s === 'attention' || s === 'unknown'
export const blocked = (s: Step) => ongoing(s) || sent(s) || held(s)
export type Copy = { title: string; body: string; tags: string }
export const coverSizes = {
  '16:10': [1600, 1000],
  '3:4': [1080, 1440],
  '16:9': [1920, 1080],
  '4:3': [1440, 1080],
  '9:16': [1080, 1920],
  '1:1': [1080, 1080],
} as const
export type CoverRatio = keyof typeof coverSizes
export const suggestedRatio: Record<Channel, CoverRatio> = {
  bilibili: '4:3',
  douyin: '3:4',
  xiaohongshu: '3:4',
}
export type Framing = { ratio: CoverRatio; x: number; y: number; zoom: number }
export type CoverChoice = { id: string; original?: string; framing?: Framing }
export const biliRatios = ['4:3', '16:9'] as const
export type BiliRatio = (typeof biliRatios)[number]
// A second artwork slot never creates another platform, upload task or submission.
export const coverSlots = [...channels, 'bilibiliWide'] as const
export type CoverSlot = (typeof coverSlots)[number]
export const coverSlot = (channel: Channel, ratio?: BiliRatio): CoverSlot =>
  channel === 'bilibili' && ratio === '16:9' ? 'bilibiliWide' : channel
export const ratioFor = (channel: Channel, ratio?: BiliRatio): CoverRatio =>
  channel === 'bilibili' && ratio ? ratio : suggestedRatio[channel]
export type CoverBrief = {
  prompt: string
  headline: string
  reference?: string
  revise?: string
  biliRatio?: BiliRatio
}
const withoutTitles = (prompt: string) => prompt.replace(/[“「"《][^”」"》]*(?:[”」"》]|$)/g, '')
// Infer only the requested cover format, ignoring dialogue, film aspect ratio and timecodes.
export function requestedBiliRatio(prompt: string): BiliRatio {
  const text = withoutTitles(prompt)
  for (const part of text.split(/[，,。！？；;\n]/)) {
    if (/抖音|小红书/i.test(part) && !/b\s*站|哔哩哔哩|bilibili/i.test(part)) continue
    const match = part.match(/\b16\s*[:：∶]\s*9\b/)
    if (!match || /\b4\s*[:：∶]\s*3\b/.test(part)) continue
    if (!/不要|不需要|不用|排除|别用|原片(?:是|为)?\s*$|第\s*$|[:：]\s*$/.test(part.slice(0, match.index)))
      return '16:9'
  }
  return '4:3'
}
// Only infer explicit destinations. Manual platform choices always take precedence.
export function requestedFormats(prompt: string): Channel[] {
  const text = withoutTitles(prompt)
  const patterns = {
    bilibili: /b\s*站|哔哩哔哩|bilibili/i,
    douyin: /抖音|douyin/i,
    xiaohongshu: /小红书|xiaohongshu/i,
  }
  const seen = new Set<Channel>()
  for (const part of text.split(/[，,。！？；;\n]/)) {
    if (/像.*一样|参考.*风格/.test(part)) continue
    if (/三[个家]?平台|全平台/.test(part)) channels.forEach((c) => seen.add(c))
    for (const c of channels) {
      const at = part.search(patterns[c])
      if (at < 0) continue
      if (/不要|不用|不需要|排除|除了|不发|别发/.test(part.slice(0, at))) seen.delete(c)
      else seen.add(c)
    }
  }
  return channels.filter((c) => seen.has(c))
}
export const coverApproaches = ['create', 'reference', 'frame'] as const
export type CoverApproach = (typeof coverApproaches)[number]
export type CoverPlan = {
  mode: CoverApproach
  summary: string
  concept: string
  composition: string
  roles?: string[]
}
export type CoverInput = { id: string; role: string; source: boolean; at?: number; portrait?: string }
export type CoverCheck = {
  status: 'match' | 'changes' | 'uncertain'
  summary: string
  correction: string
}
export type CoverDesign = CoverBrief & {
  watchFilm?: boolean
  useCast?: boolean
  inputs?: CoverInput[]
  review?: CoverCheck
  revisedPrompt?: string
  // Older records always used a still and did not store the creative plan.
  selection?: {
    mode?: CoverApproach
    summary?: string
    concept?: string
    reviewed: number
    reason: string
    headline: string
    frames: { at: number; id: string }[]
  }
  id: string
  batch: string
  film: string
  channel: Channel
  created: string
  sent: string
  state: 'queued' | 'watching' | 'generating' | 'reviewing' | 'ready' | 'failed' | 'cancelled'
  message: string
  choice?: CoverChoice
}
export const designing = (item: CoverDesign) =>
  ['queued', 'watching', 'generating', 'reviewing'].includes(item.state)
export function coverPrompt(input: CoverBrief, channel: Channel, plan?: CoverPlan) {
  const ratio = ratioFor(channel, input.biliRatio)
  if (input.revise)
    return [
      '在图 1 的' + sites[channel].short + '封面上继续修改一张，保持 ' + ratio + ' 的成品构图。',
      '如有后续附图，按每张图标明的用途校正原片人物和细节，用户明确要求改变的部分优先。',
      '只改用户要求的部分，保留未提及的人物五官、造型、背景、色调和原有文字。不要加边框、操作标记或拼图。',
      '用户的修改要求为' + input.prompt.trim(),
    ].join('\n')
  const composition = {
    bilibili:
      ratio === '4:3'
        ? '为首页推荐的 4:3 小图设计。紧凑构图，突出神情或关键动作，标题和脸都收在中部，避开右下角时长区。'
        : '为个人空间的 16:9 宽屏设计。横向铺开环境，突出人物与动作，保留两侧呼吸空间，避开右下角时长区。',
    douyin: '竖向构图。让主体从背景中清楚分离，用表情或动作抓住第一眼，重要信息避开右侧和底部操作区。',
    xiaohongshu: '竖向构图。用自然光色、细节和留白营造故事感，主体醒目，适合在双列小图中辨认。',
  }[channel]
  const headline = input.headline.trim()
  const instructions: Record<CoverApproach, string> = {
    create: '从文字创作全新画面，按需求设计视角、场景和视觉隐喻。无需复现电影截图。',
    reference:
      '按附图保留原片主体，重新设计姿势、场景、机位和版式。除用户明确要求改变的细节，五官比例、发际线、妆造、衣领、材质和标志物均以对应原帧为准。定妆照只补充同一人的细节，避免串脸、混穿和自行添加配饰。不沿用截图构图。',
    frame: '以第一张原片画面为底，保留用户指定的瞬间、人物关系与动作。其他参考仅用于补充细节。',
  }
  return [
    '为' + sites[channel].name + '创作一张视频封面，成品比例 ' + ratio + '。',
    '优先满足用户的画面要求，以下为原话。\n' + input.prompt.trim(),
    ...(plan
      ? [
          '原片内容仅供理解主题。' + plan.summary,
          '封面构思。' + plan.concept,
          instructions[plan.mode],
          ...(plan.roles ?? []).map((role, i) => '图 ' + (i + 1) + ' · ' + role),
          plan.composition,
        ]
      : input.reference
        ? ['以附图为视觉参考，保持主要人物的脸、服装和场景特征，按封面比例重新构图。']
        : []),
    '以下平台建议仅在符合用户需求时采用。' + composition,
    headline
      ? '封面只写这一行文字「' + headline + '」，逐字准确，文字清晰且与主体错开。'
      : '生成无字封面，画面不添加任何文字。',
    '重要细节落在画面中央 80% 的安全区域内。不要复制视频字幕、播放器界面、时间标记或水印。',
    ...(plan && plan.mode !== 'create'
      ? ['除用户指定的裁切或特写外，在发髻、耳尖和标题外侧留约 5% 的空间，避免贴边。']
      : []),
  ]
    .filter(Boolean)
    .join('\n')
}
export type Draft = Copy & {
  // Omitted main slots inherit the shared cover. The optional wide slot is always independent.
  covers?: Partial<Record<CoverSlot, CoverChoice | null>>
  channels: Channel[]
  overrides: Partial<Record<Channel, Partial<Copy>>>
  cover?: string
  mode: 'submit' | 'prepare'
  ai: boolean
  rights: 'original' | 'manual'
  category: string
}
export type Post = {
  channel: Channel
  title: string
  body: string
  plainBody: string
  tags: string[]
  cover?: string
  coverWide?: string
  mode: Draft['mode']
  rights: Draft['rights']
  category: string
  ai: boolean
}
export type Plan = { post: Post; errors: string[]; hints: string[] }
export type Publication = {
  id: string
  batch: string
  project: string
  film: string
  post: Post
  step: Step
  message: string
  created: string
  updated: string
}
export type Account = { state: 'idle' | 'opening' | 'ready' | 'login' | 'manual'; label?: string }
export type Report = {
  designs?: CoverDesign[]
  revision: number
  draft?: Draft
  history: Publication[]
  browser: string
  accounts: Record<Channel, Account>
}
export type Preview = {
  ticket: string
  expires: number
  plans: Plan[]
  accounts: Report['accounts']
  revision: number
}
export type PublishSummary = Pick<Publication, 'step' | 'updated' | 'project' | 'film'> & { channel: Channel }
export const newDraft = (film: LibraryItem): Draft => ({
  title: film.label || film.projectTitle,
  body: '',
  tags: '',
  channels: ['bilibili'],
  overrides: {},
  mode: 'submit',
  ai: !film.imported,
  rights: 'manual',
  category: '',
})
export function splitTags(s: string) {
  return [
    ...new Set(
      s
        .split(/[\s#，,、；;]+/u)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ]
}
export const lengthOf = (s: string) => Array.from(s).length
export function chosenCover(d: Draft, channel: Channel, ratio?: BiliRatio) {
  const slot = coverSlot(channel, ratio)
  const custom = d.covers?.[slot]
  if (slot === 'bilibiliWide') return custom?.id
  return custom === undefined ? d.cover : custom?.id
}
export function composePost(d: Draft, channel: Channel): Plan {
  const cover = chosenCover(d, channel)
  const coverWide = channel === 'bilibili' ? chosenCover(d, channel, '16:9') : undefined
  const site = sites[channel],
    values = d.overrides[channel] || {}
  const title = (values.title ?? d.title).trim(),
    body = (values.body ?? d.body).trim(),
    tags = splitTags(values.tags ?? d.tags)
  const errors: string[] = [],
    hints: string[] = []
  if (!title) errors.push('填写标题')
  if (/[\r\n]/.test(title)) errors.push('标题需在一行内')
  if (lengthOf(title) > site.limit)
    errors.push('标题超出 ' + (lengthOf(title) - site.limit) + ' 字，请单独修改')
  if (tags.length > 10 || tags.some((t) => lengthOf(t) > 20)) errors.push('最多 10 个标签，每个不超过 20 字')
  if (channel === 'bilibili' && !tags.length) errors.push('B站至少需要一个标签')
  const actual = [
    body,
    d.ai ? '本视频含 AI 生成内容。' : '',
    channel !== 'bilibili' ? tags.map((t) => '#' + t).join(' ') : '',
  ]
    .filter(Boolean)
    .join('\n')
  if (lengthOf(actual) > site.body)
    errors.push('正文及附加文字超出 ' + (lengthOf(actual) - site.body) + ' 字')
  if (d.mode === 'prepare') hints.push('仅上传并填写，由你提交')
  if (channel === 'bilibili' && d.rights !== 'original') hints.push('在 B站确认稿件类型后手动提交')
  if (channel === 'bilibili' && !d.category.trim()) hints.push('在 B站核对分区后手动提交')
  if (d.ai) hints.push('如平台另有创作声明，需本人确认')
  if (coverWide) hints.push('如创作页未能分别核对两种比例，镜织将停下等你确认')
  else if (cover) hints.push('如需裁切或补另一种封面，需本人处理')
  return {
    post: {
      channel,
      title,
      body: actual,
      plainBody: body,
      tags,
      cover,
      ...(coverWide ? { coverWide } : {}),
      mode: d.mode,
      rights: d.rights,
      category: d.category.trim(),
      ai: d.ai,
    },
    errors,
    hints,
  }
}
export const coverUrl = (project: string, cover: string) => '/publication-cover/' + project + '/' + cover
