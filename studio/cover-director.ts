import { z } from 'zod'
import { guard } from './base'
import { withVision, type AskVision } from './codex-image'
import { frame, neighbors, previewTimes, type Still } from './cover-frames'
import type { CoverCast } from './cover-cast'
import {
  sites,
  ratioFor,
  type Channel,
  type CoverBrief,
  type CoverDesign,
  type CoverPlan,
} from './publication'

export function recentIdeas(history: CoverDesign[], film: string) {
  return history
    .filter((v) => v.film === film && v.state === 'ready' && v.selection)
    .slice(0, 4)
    .map(({ channel, selection }) => ({
      channel,
      concept: selection!.concept?.slice(0, 100),
      seconds: selection!.frames.map((f) => f.at),
    }))
}
type Request = CoverBrief & {
  channels: Channel[]
  recent: ReturnType<typeof recentIdeas>
  cast?: CoverCast
  portrait?: (id: string) => Promise<Buffer | undefined>
}
type Portrait = { role: string; jpeg: Buffer }
type Reference = Still & { role: string; portrait?: Portrait }
export type Direction =
  | (CoverPlan & { frames: Reference[]; reviewed: number; headline: string; reason: string })
  | { mode: 'unavailable'; reason: string }

export const maxCoverImages = 8
const layouts = ['design', 'frame', 'unavailable'] as const
const numberId = z.number().int().nonnegative()
const name = z.string().trim().min(1).max(80)
const design = z.strictObject({
  headline: z
    .string()
    .trim()
    .max(60)
    .regex(/^[^\r\n]*$/),
  composition: z.string().trim().max(1400),
  reason: z.string().trim().min(1).max(300),
})
const concept = design.extend({
  layout: z.enum(layouts),
  concept: z.string().trim().max(100),
  subjects: z.array(z.strictObject({ name, anchor: numberId })).max(maxCoverImages),
  textOnlyQuote: z.string().trim().max(160),
})
const plan = design.extend({
  links: z
    .array(
      z.strictObject({
        frame: numberId,
        portrait: numberId,
        purpose: z.string().trim().min(1).max(200),
      }),
    )
    .max(maxCoverImages),
})
const byChannel = <T extends z.ZodType>(channels: Channel[], schema: T) =>
  z.strictObject(Object.fromEntries(channels.map((c) => [c, schema])))
const overviewSchema = (channels: Channel[]) =>
  z.strictObject({
    summary: z.string().trim().min(1).max(400),
    designs: byChannel(channels, concept),
    seek: z.number().finite(),
  })
// Keep the CLI's strict schema simple. Local validation also limits lengths and verifies references.
const text = { type: 'string' },
  integer = { type: 'integer' }
function record(properties: Record<string, unknown>) {
  return { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) }
}
const channelSchema = (channels: Channel[], fields: object) =>
  record(Object.fromEntries(channels.map((c) => [c, fields])))
const wording = { headline: text, composition: text, reason: text }
const inspectSchema = (channels: Channel[]) =>
  record({
    summary: text,
    designs: channelSchema(
      channels,
      record({
        layout: { type: 'string', enum: layouts },
        concept: text,
        ...wording,
        subjects: { type: 'array', items: record({ name: text, anchor: integer }) },
        textOnlyQuote: text,
      }),
    ),
    seek: { type: 'number' },
  })
const planSchema = record({
  links: { type: 'array', items: record({ frame: integer, portrait: integer, purpose: text }) },
  ...wording,
})
const error = '封面设计或参考画面无效，已停止生图。请检查需求或手动指定参考图。'
// Quoting a generic request for a thumbnail is not evidence for dropping all images.
const genericWords =
  /根据|结合|视频|原片|成片|内容|[帮给为]我|请|做成|制作|设计|生成|画|做|一[张幅个]|适合|全新|吸睛|吸引人|爆款|引流|高点击率|电影感|海报|封面|双人|人物|的|吧|B站|哔哩哔哩|小红书|抖音|[\p{P}\s]/giu
const pictures = (rows: Still[], cast?: CoverCast, offset = 0) =>
  rows.map(({ at }, i) => ({
    id: i + 1 + offset,
    seconds: at,
    roles: cast?.(at)?.roles,
  }))

export function readOverview(
  raw: unknown,
  channels: Channel[],
  rows: Still[],
  duration: number,
  request: string,
) {
  const result = overviewSchema(channels).safeParse(raw)
  guard(result.success, error)
  const { summary, designs, seek } = result.data
  guard(seek === -1 || (seek >= 0 && seek < duration), '指定时间超出成片范围，请核对后重试')
  const timeOf = (n: number) => (n === 0 ? seek : rows[n - 1]?.at)
  const anchors = new Set<number>()
  const detail = channels.filter((c) => {
    const idea = designs[c]
    if (idea.layout === 'unavailable') return false
    guard(idea.concept && idea.composition, error)
    if (!idea.subjects.length) {
      guard(
        idea.layout === 'design' &&
          idea.textOnlyQuote.length >= 2 &&
          request.includes(idea.textOnlyQuote) &&
          idea.textOnlyQuote.replace(genericWords, '').length >= 2,
        '没有为片中主体选择参考图。只有用户明确要求纯概念或不附图时才能省略。',
      )
      return false
    }
    guard(!idea.textOnlyQuote, error)
    for (const subject of idea.subjects) {
      const at = timeOf(subject.anchor)
      guard(at != null && at >= 0 && at < duration, error)
      anchors.add(at)
    }
    return true
  })
  return { summary, designs, detail, anchors: [...anchors], timeOf }
}
type Overview = ReturnType<typeof readOverview>
type CandidatePortrait = Portrait & { id: number; at: number[] }

export function readPlans(
  raw: unknown,
  overview: Overview,
  close: Still[],
  offset: number,
  portraits: CandidatePortrait[],
) {
  const { detail, designs, timeOf } = overview
  const result = byChannel(detail, plan).safeParse(raw)
  guard(result.success, error)
  return detail.map((channel) => {
    const value = result.data[channel]
    const idea = designs[channel]
    // Never degrade a partially grounded group to a single person or to text.
    if (!value.links.length) return { channel, value, selected: [] }
    guard(
      value.composition && value.links.length === idea.subjects.length,
      '每个主体都需要一条对应的原片参考',
    )
    const selected = value.links.map(({ frame, portrait, purpose }, i) => {
      const subject = idea.subjects[i]
      const still = close[frame - offset - 1]
      const anchor = timeOf(subject.anchor)
      guard(still && Math.abs(still.at - anchor) <= 0.321, '选帧与主体不对应')
      if (idea.layout === 'frame' && i === 0 && subject.anchor === 0)
        guard(Math.abs(still.at - anchor) < 0.001, '未取到指定时刻的画面')
      const supplement = portrait
        ? portraits.find((p) => p.id === portrait && p.at.includes(still.at))
        : undefined
      guard(!portrait || supplement, '定妆照与所选原帧不匹配')
      return { at: still.at, role: subject.name + '，' + purpose, portrait: supplement }
    })
    return { channel, value, selected }
  })
}

// A malformed design can be corrected in the same vision thread, without ever starting ImageGen.
async function decide<T>(
  ask: AskVision,
  brief: object,
  images: Buffer[],
  schema: object,
  read: (v: unknown) => T,
  check: () => void,
) {
  check()
  const raw = await ask(brief, images, schema)
  check()
  try {
    return read(raw)
  } catch (e) {
    const fixed = await ask(
      {
        stage: 'correct',
        problem: e instanceof Error ? e.message : error,
        task: '按上轮需求、附图和编号重新给出全部方案。逐个核对主体和图号，无法匹配就明确说明，不要改为纯文字。',
      },
      [],
      schema,
    )
    check()
    return read(fixed)
  }
}

async function availablePortraits(
  request: Request,
  close: Still[],
  anchors: number[],
  offset: number,
  check: () => void,
) {
  const portraits: CandidatePortrait[] = []
  const { cast, portrait } = request
  if (!cast || !portrait) return portraits
  const candidates = new Map<string, string>()
  for (const t of anchors) for (const c of cast(t)?.portraits ?? []) candidates.set(c.id, c.role)
  for (const [key, role] of candidates) {
    const at = close
      .filter((f) => cast(f.at)?.portraits.some((c) => c.id === key && c.role === role))
      .map((f) => f.at)
    if (!at.length) continue
    check()
    const jpeg = await portrait(key)
    if (jpeg) portraits.push({ id: offset + portraits.length + 1, role, jpeg, at })
    if (portraits.length >= maxCoverImages) break
  }
  return portraits
}

export async function directCovers(
  file: string,
  request: Request,
  signal: AbortSignal,
  check: () => void,
  notify: (stage: string) => void,
) {
  const { prompt, headline, channels, cast } = request
  const destinations = channels.map((key) => ({
    key,
    site: sites[key].short,
    ratio: ratioFor(key, request.biliRatio),
  }))
  const sample = async (times: number[], size: number, message: string) => {
    const rows: Still[] = []
    for (const [i, t] of times.entries()) {
      check()
      notify(message + ' · ' + (i + 1) + '/' + times.length)
      const shot = await frame(file, t, size, signal)
      if (shot) rows.push(shot)
    }
    check()
    guard(rows.length, '没有读到可用的原帧，请检查视频或手选参考图')
    return rows
  }
  check()
  notify('正在本机分析成片')
  const { duration, times } = await previewTimes(file, signal)
  const overview = await sample(times, 640, '正在提取全片代表帧')
  const { summary, designs, choices, reviewed } = await withVision(signal, async (ask) => {
    notify('Codex 正在结合需求和 ' + overview.length + ' 张画面设计封面')
    const first = await decide(
      ask,
      {
        stage: 'overview',
        request: prompt,
        headline,
        destinations,
        recent: request.recent,
        duration,
        frames: pictures(overview, cast),
        task: [
          '阅读用户原话，看按时间排列的成片抽帧。summary 用一两句概括可见内容。roles 是对应镜头的角色线索，以画面为准，禁止猜测身份和剧情。',
          '为每个平台分别设计封面。先确定观看者在小图上最想点开的瞬间、关系或悬念，明确谁是主体，再设计独特的机位、空间、留白与光线。recent 仅供避免重复构思，允许复用最准确的人物参考。',
          '构图和参考图分开决定。layout 默认 design，可重新构图、换场景、让不同镜头的人同框。只有指定原画面做底图才选 frame。找不到指定主体时选 unavailable，并说明原因。',
          '默认必须带图，包括泛需求、爆款引流、全新海报、不要截图。凡出现片中人物、服饰、场景或物件，在 subjects 分别列出每个主体的可辨外观 name 和最清楚的 frames.id 作为 anchor。双人必须覆盖两人，多人最多八项。以原片为底时第一项对应底图。指定时刻可填 seek 秒数并将对应 anchor 填 0，否则 seek 填 -1。',
          'textOnlyQuote 通常为空。仅当用户明确要求不附图，或明确要求完全独立于片中主体的纯概念视觉时，才允许 subjects 为空，textOnlyQuote 逐字摘录支持该决定的用户原话。宽泛需求不属于例外。',
          'concept 一句话概括创意，composition 写直接给生图工具的完整构图。忠实保留片中人物的脸、发型、衣料、配饰、肤质及物件特征，别凭空补造服装。reason 简述设计意图。',
          'headline 仅写封面大字，指定原文逐字保留，要求代拟就提炼一句有依据的短句。未要求文字时填空字符串。',
        ].join('\n'),
      },
      overview.map((r) => r.jpeg),
      inspectSchema(channels),
      (v) => readOverview(v, channels, overview, duration, prompt),
      check,
    )
    const { summary, designs, detail, anchors } = first
    if (!detail.length) return { summary, designs, choices: [], reviewed: overview.length }
    // Keep every chosen subject, even when several platforms need different leads.
    const extra = neighbors(anchors, duration).filter((t) => !anchors.some((a) => Math.abs(t - a) < 0.04))
    const close = await sample(
      [...anchors, ...extra.slice(0, Math.max(0, 18 - anchors.length))].sort((a, b) => a - b),
      960,
      '正在核对人物与原片细节',
    )
    const pics = pictures(close, cast, overview.length)
    const portraits = await availablePortraits(request, close, anchors, overview.length + close.length, check)
    notify(
      '正在逐个匹配主体 · ' +
        close.length +
        ' 张原帧' +
        (portraits.length ? ' · ' + portraits.length + ' 张定妆照' : ''),
    )
    const choices = await decide(
      ask,
      {
        stage: 'close',
        request: prompt,
        headline,
        destinations: destinations.filter((d) => detail.includes(d.key)),
        designs: Object.fromEntries(detail.map((c) => [c, designs[c]])),
        frames: pics,
        portraits: portraits.map((p) => ({
          id: p.id,
          role: p.role,
          frames: pics.filter((f) => p.at.includes(f.seconds)).map((f) => f.id),
        })),
        candidates: Object.fromEntries(
          detail.map((c) => [
            c,
            designs[c].subjects.map(({ anchor }) =>
              pics.filter((f) => Math.abs(f.seconds - first.timeOf(anchor)) <= 0.321).map((f) => f.id),
            ),
          ]),
        ),
        task: [
          '附图按 frames 后 portraits 顺序。按每个平台 subjects 顺序逐一核对，links 数量和顺序必须完全对应。frame 只能从对应 candidates 列表中选本轮清晰原帧编号。优先五官清楚、角度好、无运动模糊或遮挡且造型正确的帧。指定精确时刻做底图时第一项必须用原时刻。',
          'portrait 仅在对应 frames 含所选帧、外观和妆造确实一致且有助于补足脸部细节时填定妆照编号，否则填 0。脸、衣领、配饰冲突时以成片为准。多人不能互换。任何必需主体找不到就令该平台 links 为空并在 reason 解释，不能丢掉其中一人或改用文字猜。',
          'purpose 说明此人或物在成图中的位置，以及必须从原帧保留的具体五官、发型、衣领和材质等可见特征。不得添加原片不存在的饰品，用户指定变化优先。每张参考会真实传入 ImageGen。',
          'composition 直接写完整成图要求。design 重新安排姿势、光线和构图，frame 保留第一张的具体瞬间。避免罗列不相关剧情，不写图片编号、文件名或工具指令。reason 说明采用这些图的依据。headline 沿用上轮，用户指定原文逐字保留，未要求文字则为空。',
        ].join('\n'),
      },
      [...close, ...portraits].map((r) => r.jpeg),
      channelSchema(detail, planSchema),
      (v) => readPlans(v, first, close, overview.length, portraits),
      check,
    )
    return { summary, designs, choices, reviewed: overview.length + close.length }
  })
  check()
  const originals = new Map<number, Still>()
  const plans = new Map<Channel, Direction>()
  for (const channel of channels) {
    const idea = designs[channel],
      choice = choices.find((c) => c.channel === channel)
    const value = choice?.value ?? idea
    if (idea.layout === 'unavailable' || (idea.subjects.length && !choice?.selected.length)) {
      plans.set(channel, { mode: 'unavailable', reason: value.reason })
      continue
    }
    const frames: Reference[] = []
    for (const { at, role, portrait } of choice?.selected ?? []) {
      check()
      notify('正在提取清晰原帧 · ' + at + ' 秒')
      const still = originals.get(at) || (await frame(file, at, 1920, signal))
      check()
      guard(still, '无法提取选中的原帧，未提交生图')
      originals.set(at, still)
      frames.push({ ...still, role, portrait })
    }
    plans.set(channel, {
      mode: idea.layout === 'frame' ? 'frame' : frames.length ? 'reference' : 'create',
      summary,
      concept: idea.concept,
      frames,
      reviewed,
      composition: value.composition,
      headline: headline || idea.headline,
      reason: value.reason,
    })
  }
  return plans
}
